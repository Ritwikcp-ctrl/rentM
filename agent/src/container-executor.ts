import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { JobFileEntry } from './executor.js';

export interface CgroupV2Limits {
  memoryMaxBytes: bigint;
  memorySwapMaxBytes: bigint;
  cpuQuotaUs: number;
  cpuPeriodUs: number;
  pidsMax: number;
  ioMaxLine?: string;
}

export interface EgressPolicyPlan {
  mode: 'DENY_ALL' | 'ALLOWLIST';
  dockerNetwork: string;
  allowedHosts: string[];
  iptablesRules: string[];
}

export interface BatchJobRequest {
  jobId: string;
  jobType: string;
  imageRef: string;
  command: string[];
  envVars?: Record<string, string>;
  egressAllowlist: string[];
  inputArtifactUris: string[];
  outputArtifactUris: string[];
  cpuCoresLimit: number;
  ramMbLimit: number;
  pidsLimit: number;
  ioMaxBps?: number | null;
  timeoutSec: number;
  workDir: string;
  inputFiles?: JobFileEntry[];
  cgroupRootDir?: string;
}

export interface BatchExecutionResult {
  succeeded: boolean;
  exitCode: number;
  billableSeconds: number;
  outputSummary: string;
  outputFiles: JobFileEntry[];
  outputSha256: string;
  runtimeUsed: string;
  cgroupLimits: CgroupV2Limits;
  egressPolicy: EgressPolicyPlan;
  errorMessage?: string;
}

export interface ContainerCommandRunner {
  checkGvisorAvailable(): boolean;
  runContainer(params: {
    args: string[];
    timeoutSec: number;
    cgroupDir?: string;
  }): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }>;
}

const MAX_OUTPUT_CHARS = 4096;

function appendBounded(current: string, chunk: string): string {
  const combined = current + chunk;
  return combined.length <= MAX_OUTPUT_CHARS ? combined : combined.slice(0, MAX_OUTPUT_CHARS);
}

/**
 * Compute cgroup v2 controller values (`memory.max`, `cpu.max`, `pids.max`, `io.max`).
 */
export function buildCgroupV2Limits(params: {
  cpuCoresLimit: number;
  ramMbLimit: number;
  pidsLimit: number;
  ioMaxBps?: number | null;
  blockDeviceMajorMinor?: string;
}): CgroupV2Limits {
  const cpuPeriodUs = 100_000;
  const cpuQuotaUs = Math.max(10_000, params.cpuCoresLimit * cpuPeriodUs);
  const memoryMaxBytes = BigInt(params.ramMbLimit) * 1024n * 1024n;
  const dev = params.blockDeviceMajorMinor ?? '8:0';

  return {
    memoryMaxBytes,
    memorySwapMaxBytes: 0n,
    cpuQuotaUs,
    cpuPeriodUs,
    pidsMax: params.pidsLimit,
    ...(params.ioMaxBps
      ? { ioMaxLine: `${dev} rbps=${params.ioMaxBps} wbps=${params.ioMaxBps}` }
      : {}),
  };
}

/**
 * Write cgroup v2 controller files into a target cgroup directory.
 */
export async function applyCgroupV2ControlFiles(
  cgroupDir: string,
  limits: CgroupV2Limits,
): Promise<void> {
  await mkdir(cgroupDir, { recursive: true });
  await writeFile(path.join(cgroupDir, 'memory.max'), `${limits.memoryMaxBytes}\n`, 'utf8');
  await writeFile(path.join(cgroupDir, 'memory.swap.max'), `${limits.memorySwapMaxBytes}\n`, 'utf8');
  await writeFile(
    path.join(cgroupDir, 'cpu.max'),
    `${limits.cpuQuotaUs} ${limits.cpuPeriodUs}\n`,
    'utf8',
  );
  await writeFile(path.join(cgroupDir, 'pids.max'), `${limits.pidsMax}\n`, 'utf8');
  if (limits.ioMaxLine) {
    await writeFile(path.join(cgroupDir, 'io.max'), `${limits.ioMaxLine}\n`, 'utf8');
  }
}

/**
 * Build deny-by-default egress rules and per-job allowlist filters.
 */
export function buildEgressPolicyPlan(
  jobType: string,
  egressAllowlist: string[],
): EgressPolicyPlan {
  const sanitized = egressAllowlist
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry !== '*' && entry !== '0.0.0.0/0' && entry !== '::/0');

  if (
    sanitized.length === 0 ||
    jobType === 'OFFLINE_BATCH' ||
    jobType === 'DETERMINISTIC_COMPUTE'
  ) {
    return {
      mode: 'DENY_ALL',
      dockerNetwork: 'none',
      allowedHosts: [],
      iptablesRules: [
        '-P OUTPUT DROP',
        '-A OUTPUT -o lo -j ACCEPT',
      ],
    };
  }

  const allowRules = sanitized.map((host) => `-A OUTPUT -d ${host} -j ACCEPT`);
  return {
    mode: 'ALLOWLIST',
    dockerNetwork: 'rentm-isolated',
    allowedHosts: sanitized,
    iptablesRules: [
      '-P OUTPUT DROP',
      '-A OUTPUT -o lo -j ACCEPT',
      '-A OUTPUT -m state --state ESTABLISHED,RELATED -j ACCEPT',
      ...allowRules,
    ],
  };
}

/**
 * Build Docker + gVisor (`--runtime=runsc`) invocation arguments with cgroup and egress flags.
 */
export function buildDockerRunscArgs(params: {
  jobId: string;
  imageRef: string;
  command: string[];
  envVars?: Record<string, string>;
  ramMbLimit: number;
  cpuCoresLimit: number;
  pidsLimit: number;
  egressPolicy: EgressPolicyPlan;
  inDir: string;
  outDir: string;
}): string[] {
  const envArgs: string[] = [];
  if (params.envVars) {
    for (const [key, val] of Object.entries(params.envVars)) {
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        envArgs.push('-e', `${key}=${val}`);
      }
    }
  }

  return [
    'run',
    '--rm',
    '--name',
    `rentm-job-${params.jobId}`,
    '--runtime=runsc',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=256m',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--memory',
    `${params.ramMbLimit}m`,
    '--memory-swap',
    `${params.ramMbLimit}m`,
    '--cpus',
    String(params.cpuCoresLimit),
    '--pids-limit',
    String(params.pidsLimit),
    '--network',
    params.egressPolicy.dockerNetwork,
    '-v',
    `${params.inDir}:/workspace/in:ro`,
    '-v',
    `${params.outDir}:/workspace/out:rw`,
    '-w',
    '/workspace/in',
    ...envArgs,
    params.imageRef,
    ...params.command,
  ];
}

/**
 * Compute deterministic SHA-256 digest across sorted output files and summary output.
 */
export function computeDeterministicOutputSha256(
  outputFiles: JobFileEntry[],
  outputSummary: string,
): string {
  const hash = createHash('sha256');
  const sorted = [...outputFiles].sort((a, b) => a.fileName.localeCompare(b.fileName));
  for (const file of sorted) {
    hash.update(`FILE:${file.fileName}:${file.bytes.byteLength}:`);
    hash.update(file.bytes);
  }
  hash.update(`STDOUT:${outputSummary}`);
  return hash.digest('hex');
}

/**
 * Check if an outbound host is permitted under the job's egress policy.
 */
export function isEgressHostPermitted(policy: EgressPolicyPlan, targetHost: string): boolean {
  if (policy.mode === 'DENY_ALL') {
    return false;
  }
  const normalized = targetHost.trim().toLowerCase();
  return policy.allowedHosts.some((allowed) => allowed.toLowerCase() === normalized);
}

/**
 * Production gVisor (`runsc`) + Docker command runner.
 */
export class DockerGvisorRunner implements ContainerCommandRunner {
  public checkGvisorAvailable(): boolean {
    try {
      execFileSync('runsc', ['--version'], {
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return true;
    } catch {
      try {
        const runtimes = execFileSync('docker', ['info', '--format', '{{json .Runtimes}}'], {
          timeout: 2000,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        return runtimes.includes('"runsc"');
      } catch {
        return false;
      }
    }
  }

  public async runContainer(params: {
    args: string[];
    timeoutSec: number;
  }): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }> {
    return new Promise((resolve) => {
      const child = spawn('docker', params.args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let timedOut = false;

      child.stdout.on('data', (chunk: Buffer) => {
        stdout = appendBounded(stdout, chunk.toString('utf8'));
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = appendBounded(stderr, chunk.toString('utf8'));
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, params.timeoutSec * 1000);

      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({
          exitCode: 127,
          stdout: stdout.trim(),
          stderr: err.message,
          timedOut: false,
        });
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({
          exitCode: code ?? (timedOut ? 124 : 1),
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          timedOut,
        });
      });
    });
  }
}

async function collectOutputFiles(outDir: string): Promise<JobFileEntry[]> {
  try {
    const entries = await readdir(outDir, { withFileTypes: true });
    const files: JobFileEntry[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const bytes = await readFile(path.join(outDir, entry.name));
      if (bytes.byteLength <= 5_000_000) {
        files.push({ fileName: entry.name, bytes });
      }
    }
    return files;
  } catch {
    return [];
  }
}

/**
 * Execute an OCI batch job strictly inside gVisor (`runsc`) with cgroup v2 limits
 * and deny-by-default egress policy. Never silently falls back to plain `runc`.
 */
export async function executeBatchContainerJob(
  params: BatchJobRequest,
  runner: ContainerCommandRunner = new DockerGvisorRunner(),
): Promise<BatchExecutionResult> {
  const startMs = Date.now();
  const cgroupLimits = buildCgroupV2Limits({
    cpuCoresLimit: params.cpuCoresLimit,
    ramMbLimit: params.ramMbLimit,
    pidsLimit: params.pidsLimit,
    ...(params.ioMaxBps !== undefined ? { ioMaxBps: params.ioMaxBps } : {}),
  });
  const egressPolicy = buildEgressPolicyPlan(params.jobType, params.egressAllowlist);

  if (!runner.checkGvisorAvailable()) {
    return {
      succeeded: false,
      exitCode: 126,
      billableSeconds: 0,
      outputSummary: '',
      outputFiles: [],
      outputSha256: computeDeterministicOutputSha256([], ''),
      runtimeUsed: 'unavailable',
      cgroupLimits,
      egressPolicy,
      errorMessage: 'gVisor (runsc) runtime is required and unavailable on this worker; refusing plain runc fallback',
    };
  }

  const jobDir = path.join(params.workDir, params.jobId);
  const inDir = path.join(jobDir, 'in');
  const outDir = path.join(jobDir, 'out');
  await mkdir(inDir, { recursive: true });
  await mkdir(outDir, { recursive: true });

  if (params.inputFiles) {
    for (const file of params.inputFiles) {
      await writeFile(path.join(inDir, path.basename(file.fileName)), file.bytes);
    }
  }

  for (const uri of params.inputArtifactUris) {
    if (isEgressHostPermitted(egressPolicy, uri)) {
      const res = await fetch(uri);
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const fileName = path.basename(new URL(uri).pathname) || 'input.bin';
        await writeFile(path.join(inDir, fileName), buf);
      }
    }
  }

  if (params.cgroupRootDir) {
    await applyCgroupV2ControlFiles(path.join(params.cgroupRootDir, params.jobId), cgroupLimits);
  }

  try {
    const dockerArgs = buildDockerRunscArgs({
      jobId: params.jobId,
      imageRef: params.imageRef,
      command: params.command,
      ramMbLimit: params.ramMbLimit,
      cpuCoresLimit: params.cpuCoresLimit,
      pidsLimit: params.pidsLimit,
      egressPolicy,
      inDir,
      outDir,
      ...(params.envVars !== undefined ? { envVars: params.envVars } : {}),
    });

    const outcome = await runner.runContainer({
      args: dockerArgs,
      timeoutSec: params.timeoutSec,
      ...(params.cgroupRootDir
        ? { cgroupDir: path.join(params.cgroupRootDir, params.jobId) }
        : {}),
    });

    const outputFiles = await collectOutputFiles(outDir);
    const billableSeconds = Math.max(1, Math.ceil((Date.now() - startMs) / 1000));
    const succeeded = !outcome.timedOut && outcome.exitCode === 0;
    const outputSummary = outcome.stdout || outcome.stderr;
    const outputSha256 = computeDeterministicOutputSha256(outputFiles, outputSummary);
    const errorMessage = outcome.timedOut
      ? `Job exceeded ${params.timeoutSec}s execution timeout`
      : !succeeded
        ? outcome.stderr || `Container exited with code ${outcome.exitCode}`
        : undefined;

    return {
      succeeded,
      exitCode: outcome.exitCode,
      billableSeconds,
      outputSummary,
      outputFiles,
      outputSha256,
      runtimeUsed: 'runsc',
      cgroupLimits,
      egressPolicy,
      ...(errorMessage !== undefined ? { errorMessage } : {}),
    };
  } finally {
    await rm(jobDir, { recursive: true, force: true });
  }
}
