import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { hardwareSpecInputSchema } from '@compute/validation';
import {
  applyCgroupV2ControlFiles,
  buildCgroupV2Limits,
  buildDockerRunscArgs,
  buildEgressPolicyPlan,
  executeBatchContainerJob,
  isEgressHostPermitted,
  type ContainerCommandRunner,
} from '../src/container-executor.js';
import { loadCredentials, saveCredentials } from '../src/credentials.js';
import {
  DiskSliceManager,
  LinuxDiskSliceDriver,
  type DiskSliceSystemDriver,
} from '../src/disk-slice.js';
import { executeJobCommand } from '../src/executor.js';
import { collectHardwareSpec, parseNvidiaSmiOutput } from '../src/hardware.js';
import { WorkerAgent } from '../src/worker.js';

describe('@compute/agent unit & runtime checks', () => {
  const tempDirs: string[] = [];

  after(async () => {
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('collects valid host hardware capabilities and parses nvidia-smi output', () => {
    const hw = collectHardwareSpec();
    const parsed = hardwareSpecInputSchema.safeParse(hw);
    assert.equal(parsed.success, true);
    assert.ok(hw.cpuCores >= 1);
    assert.ok(hw.ramTotalMb >= 256);
    assert.ok(hw.diskTotalGb >= 1);

    assert.deepEqual(parseNvidiaSmiOutput(''), {
      gpuCount: 0,
      supportsNvidiaRuntime: false,
    });
    assert.deepEqual(
      parseNvidiaSmiOutput('NVIDIA GeForce RTX 4090, 24564\nNVIDIA GeForce RTX 4090, 24564\n'),
      {
        gpuCount: 2,
        supportsNvidiaRuntime: true,
        gpuModel: 'NVIDIA GeForce RTX 4090',
        gpuVramMb: 24564,
      },
    );
  });

  it('saves and reloads device credentials with 0600 permissions', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'compute-agent-creds-'));
    tempDirs.push(dir);
    const credsPath = path.join(dir, 'credentials.json');

    assert.equal(await loadCredentials(credsPath), null);

    await saveCredentials(credsPath, {
      workerId: 'w-1',
      deviceId: 'dev-1',
      deviceSecret: 'secret-1',
    });

    const loaded = await loadCredentials(credsPath);
    assert.deepEqual(loaded, {
      workerId: 'w-1',
      deviceId: 'dev-1',
      deviceSecret: 'secret-1',
    });

    const fileStats = await stat(credsPath);
    assert.equal(fileStats.mode & 0o777, 0o600);
  });

  it('executes allowlisted node commands with input/output files and blocks disallowed binaries', async () => {
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'compute-agent-exec-'));
    tempDirs.push(workDir);

    const ok = await executeJobCommand({
      jobId: randomUUID(),
      command: [
        'node',
        '-e',
        'const fs=require("fs"); const v=fs.readFileSync("in.txt","utf8"); fs.writeFileSync("out/res.txt", v.toUpperCase()); console.log("agent-exec-ok")',
      ],
      timeoutSec: 10,
      workDir,
      inputFiles: [{ fileName: 'in.txt', bytes: Buffer.from('hello', 'utf8') }],
    });
    assert.equal(ok.succeeded, true);
    assert.equal(ok.exitCode, 0);
    assert.equal(ok.outputSummary, 'agent-exec-ok');
    assert.equal(ok.outputFiles.length, 1);
    assert.equal(ok.outputFiles[0]?.fileName, 'res.txt');
    assert.equal(ok.outputFiles[0]?.bytes.toString('utf8'), 'HELLO');

    const blocked = await executeJobCommand({
      jobId: randomUUID(),
      command: ['bash', '-c', 'echo nope'],
      timeoutSec: 10,
      workDir,
    });
    assert.equal(blocked.succeeded, false);
    assert.equal(blocked.exitCode, 126);
    assert.match(blocked.errorMessage ?? '', /allowlist/i);
  });

  it('enrolls, sends heartbeat, syncs artifacts, claims job, executes, and reports completion', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'compute-agent-e2e-'));
    tempDirs.push(dir);
    const credsPath = path.join(dir, 'credentials.json');
    const workDir = path.join(dir, 'jobs');

    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: unknown }> = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(init.body as string) : null;
      calls.push({ url, method, body });

      if (url.endsWith('/api/v1/workers/enroll')) {
        return new Response(
          JSON.stringify({
            data: {
              worker: { id: 'worker-123', name: 'node-1', status: 'ONLINE' },
              deviceId: 'dev-123',
              deviceSecret: 'sec-123',
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/v1/workers/heartbeat')) {
        return new Response(
          JSON.stringify({ data: { id: 'worker-123', status: 'ONLINE' } }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/v1/jobs/claim')) {
        return new Response(
          JSON.stringify({
            data: {
              job: {
                id: 'job-999',
                command: ['node', '-e', 'console.log(21*2)'],
                timeoutSec: 10,
              },
              assignment: {
                id: 'assign-999',
                fencingToken: 1,
                leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/v1/jobs/job-999/worker-artifacts') && method === 'GET') {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url.endsWith('/api/v1/jobs/job-999/complete')) {
        return new Response(
          JSON.stringify({ data: { job: { id: 'job-999', status: 'COMPLETED' } } }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ error: { message: 'Unexpected URL' } }), {
        status: 404,
      });
    }) as typeof fetch;

    try {
      const agent = new WorkerAgent({
        apiBaseUrl: 'http://127.0.0.1:4000',
        credentialsPath: credsPath,
        workDir,
        diskSlicesDir: path.join(dir, 'slices'),
        heartbeatIntervalSec: 15,
        pollIntervalSec: 5,
        enrollmentToken: 'tok-abc-123456789012345',
        agentVersion: '0.1.0',
        wgInterface: 'wg0',
        sftpBindHost: '127.0.0.1',
        sftpPortBase: 22200,
        executionMode: 'local',
      });

      await agent.heartbeatOnce();
      const processedJobId = await agent.pollAndExecuteOnce();
      assert.equal(processedJobId, 'job-999');

      const completeCall = calls.find((c) => c.url.endsWith('/api/v1/jobs/job-999/complete'));
      assert.ok(completeCall);
      assert.equal(
        (completeCall.body as { outputSummary: string; fencingToken: number; succeeded: boolean })
          .outputSummary,
        '42',
      );
      assert.equal((completeCall.body as { fencingToken: number }).fencingToken, 1);
      assert.equal((completeCall.body as { succeeded: boolean }).succeeded, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('allocates and formats an ext4 loopback file with fallocate + mkfs.ext4 and serves consumer-only SFTP via sshd', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'compute-agent-sftp-'));
    tempDirs.push(dir);

    // 1. Real fallocate + mkfs.ext4 on a small 4 MB sparse image
    const imgPath = path.join(dir, 'slice.img');
    execFileSync('fallocate', ['-l', '4M', imgPath]);
    execFileSync('/usr/sbin/mkfs.ext4', ['-F', '-m', '0', imgPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const imgStat = await stat(imgPath);
    assert.equal(imgStat.size, 4 * 1024 * 1024);

    // 2. Real sshd + sftp upload/download with consumer-only key & 0700 directory permissions
    const consumerKeyPath = path.join(dir, 'consumer_ed25519');
    const wrongKeyPath = path.join(dir, 'wrong_ed25519');
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-f', consumerKeyPath]);
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-f', wrongKeyPath]);
    const consumerPubKey = (await readFile(`${consumerKeyPath}.pub`, 'utf8')).trim();

    const realDriver = new LinuxDiskSliceDriver();
    const unprivilegedMountDriver: DiskSliceSystemDriver = {
      allocateAndFormatExt4: async () => {},
      mountLoopback: async (_img, mountPath) => {
        await mkdir(mountPath, { recursive: true });
      },
      unmountLoopback: async () => {},
      measureFilesystem: (targetPath, fallback) =>
        realDriver.measureFilesystem(targetPath, fallback),
      startSftpServer: (params) => realDriver.startSftpServer(params),
      stopSftpServer: (proc) => realDriver.stopSftpServer(proc),
    };

    const manager = new DiskSliceManager({
      slicesDir: path.join(dir, 'slices'),
      bindHost: '127.0.0.1',
      portBase: 24500,
      driver: unprivilegedMountDriver,
    });

    const leaseId = `lease-${randomUUID().slice(0, 8)}`;
    const slice = await manager.provisionSlice({
      leaseId,
      sizeGb: 10,
      quotaBytes: 10n * 1024n * 1024n * 1024n,
      consumerPublicKey: consumerPubKey,
      wgTunnelIp: '127.0.0.1',
    });

    try {
      const dataStat = await stat(slice.dataPath);
      assert.equal(dataStat.mode & 0o777, 0o700);

      const uploadSrc = path.join(dir, 'upload.bin');
      const downloadDst = path.join(dir, 'download.bin');
      const payload = Buffer.from('rentm-ext4-sftp-payload-verified', 'utf8');
      await writeFile(uploadSrc, payload);

      const batchFile = path.join(dir, 'sftp.batch');
      await writeFile(batchFile, `put ${uploadSrc} payload.bin\nget payload.bin ${downloadDst}\n`);

      execFileSync(
        'sftp',
        [
          '-F',
          '/dev/null',
          '-b',
          batchFile,
          '-P',
          String(slice.sftpPort),
          '-i',
          consumerKeyPath,
          '-o',
          'StrictHostKeyChecking=no',
          '-o',
          'UserKnownHostsFile=/dev/null',
          '-o',
          'BatchMode=yes',
          `${slice.sftpUsername}@${slice.sftpHost}`,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );

      const downloaded = await readFile(downloadDst);
      assert.deepEqual(downloaded, payload);

      // Unauthorized key must be rejected
      assert.throws(() => {
        execFileSync(
          'sftp',
          [
            '-F',
            '/dev/null',
            '-b',
            batchFile,
            '-P',
            String(slice.sftpPort),
            '-i',
            wrongKeyPath,
            '-o',
            'StrictHostKeyChecking=no',
            '-o',
            'UserKnownHostsFile=/dev/null',
            '-o',
            'BatchMode=yes',
            `${slice.sftpUsername}@${slice.sftpHost}`,
          ],
          { stdio: ['ignore', 'pipe', 'pipe'] },
        );
      });
    } finally {
      await manager.releaseSlice(leaseId);
    }
  });

  it('syncs pending disk-slice PROVISION and RELEASE commands via WorkerAgent', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'compute-agent-sync-disk-'));
    tempDirs.push(dir);
    const credsPath = path.join(dir, 'credentials.json');
    await saveCredentials(credsPath, {
      workerId: 'w-disk-1',
      deviceId: 'dev-disk-1',
      deviceSecret: 'sec-disk-1',
    });

    const originalFetch = globalThis.fetch;
    const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
    let phase: 'PROVISION' | 'RELEASE' = 'PROVISION';

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
      if (init?.method === 'POST') {
        posted.push({ url, body });
      }

      if (url.endsWith('/api/v1/disk/leases/worker/pending')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                leaseId: 'lease-sync-1',
                action: phase,
                sizeGb: 10,
                quotaBytes: String(10 * 1024 * 1024 * 1024),
                consumerPublicKey:
                  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKeyForSyncTest user@test',
                wgTunnelIp: '127.0.0.1',
                expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ data: { id: 'lease-sync-1' } }), { status: 200 });
    }) as typeof fetch;

    const fakeDriver: DiskSliceSystemDriver = {
      allocateAndFormatExt4: async () => {},
      mountLoopback: async (_img, mountPath) => {
        await mkdir(mountPath, { recursive: true });
      },
      unmountLoopback: async () => {},
      measureFilesystem: async (_path, quota) => ({ quotaBytes: quota, usedBytes: 1024n }),
      startSftpServer: async () => ({ killed: false, exitCode: 0, kill: () => true }) as never,
      stopSftpServer: async () => {},
    };

    try {
      const agent = new WorkerAgent(
        {
          apiBaseUrl: 'http://127.0.0.1:4000',
          credentialsPath: credsPath,
          workDir: path.join(dir, 'jobs'),
          diskSlicesDir: path.join(dir, 'slices'),
          heartbeatIntervalSec: 15,
          pollIntervalSec: 5,
          agentVersion: '0.1.0',
          wgInterface: 'wg0',
          sftpBindHost: '127.0.0.1',
          sftpPortBase: 24600,
          executionMode: 'local',
        },
        { diskSliceDriver: fakeDriver },
      );

      const provisionedCount = await agent.syncDiskSlicesOnce();
      assert.equal(provisionedCount, 1);
      const provCall = posted.find((c) => c.url.endsWith('/lease-sync-1/provisioned'));
      assert.ok(provCall);
      assert.equal(provCall.body['succeeded'], true);
      assert.equal(provCall.body['sftpHost'], '127.0.0.1');

      phase = 'RELEASE';
      const releasedCount = await agent.syncDiskSlicesOnce();
      assert.equal(releasedCount, 1);
      const relCall = posted.find((c) => c.url.endsWith('/lease-sync-1/released'));
      assert.ok(relCall);
      assert.equal(relCall.body['succeeded'], true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('writes cgroup v2 limits, enforces runsc (no runc fallback), blocks non-allowlisted egress, and produces deterministic hashes', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'compute-agent-gvisor-'));
    tempDirs.push(dir);
    const cgroupRoot = path.join(dir, 'cgroup');
    const workDir = path.join(dir, 'jobs');

    // 1. Cgroup v2 control file generation
    const limits = buildCgroupV2Limits({
      cpuCoresLimit: 2,
      ramMbLimit: 512,
      pidsLimit: 64,
      ioMaxBps: 10_485_760,
    });
    const jobCgDir = path.join(cgroupRoot, 'job-cg-1');
    await applyCgroupV2ControlFiles(jobCgDir, limits);
    assert.equal((await readFile(path.join(jobCgDir, 'memory.max'), 'utf8')).trim(), String(512 * 1024 * 1024));
    assert.equal((await readFile(path.join(jobCgDir, 'memory.swap.max'), 'utf8')).trim(), '0');
    assert.equal((await readFile(path.join(jobCgDir, 'cpu.max'), 'utf8')).trim(), '200000 100000');
    assert.equal((await readFile(path.join(jobCgDir, 'pids.max'), 'utf8')).trim(), '64');
    assert.equal((await readFile(path.join(jobCgDir, 'io.max'), 'utf8')).trim(), '8:0 rbps=10485760 wbps=10485760');

    // 2. Egress deny-by-default vs allowlist
    const denyPolicy = buildEgressPolicyPlan('OFFLINE_BATCH', ['evil.example.com']);
    assert.equal(denyPolicy.mode, 'DENY_ALL');
    assert.equal(denyPolicy.dockerNetwork, 'none');
    assert.equal(isEgressHostPermitted(denyPolicy, 'evil.example.com'), false);

    const allowPolicy = buildEgressPolicyPlan('ARTIFACT_PIPELINE', ['artifacts.internal']);
    assert.equal(allowPolicy.mode, 'ALLOWLIST');
    assert.equal(isEgressHostPermitted(allowPolicy, 'artifacts.internal'), true);
    assert.equal(isEgressHostPermitted(allowPolicy, 'blocked.external.test'), false);

    // 3. Refuses plain runc fallback when runsc is unavailable
    const noGvisorRunner: ContainerCommandRunner = {
      checkGvisorAvailable: () => false,
      runContainer: async () => {
        throw new Error('Should never execute without runsc');
      },
    };
    const refused = await executeBatchContainerJob(
      {
        jobId: 'job-no-runsc',
        jobType: 'DETERMINISTIC_COMPUTE',
        imageRef: 'alpine:3.20',
        command: ['echo', 'hi'],
        egressAllowlist: [],
        inputArtifactUris: [],
        outputArtifactUris: [],
        cpuCoresLimit: 1,
        ramMbLimit: 256,
        pidsLimit: 32,
        timeoutSec: 30,
        workDir,
      },
      noGvisorRunner,
    );
    assert.equal(refused.succeeded, false);
    assert.match(refused.errorMessage ?? '', /runsc/i);

    // 4. Executes with --runtime=runsc, deterministic SHA-256 across two runs
    let capturedArgs: string[] = [];
    const mockRunscRunner: ContainerCommandRunner = {
      checkGvisorAvailable: () => true,
      runContainer: async ({ args }) => {
        capturedArgs = args;
        return { exitCode: 0, stdout: 'deterministic-42', stderr: '', timedOut: false };
      },
    };
    const req = {
      jobId: 'job-runsc-1',
      jobType: 'DETERMINISTIC_COMPUTE',
      imageRef: 'alpine:3.20',
      command: ['echo', 'deterministic-42'],
      egressAllowlist: [],
      inputArtifactUris: [],
      outputArtifactUris: [],
      cpuCoresLimit: 2,
      ramMbLimit: 512,
      pidsLimit: 64,
      timeoutSec: 30,
      workDir,
      cgroupRootDir: cgroupRoot,
    };
    const run1 = await executeBatchContainerJob(req, mockRunscRunner);
    const run2 = await executeBatchContainerJob({ ...req, jobId: 'job-runsc-2' }, mockRunscRunner);

    assert.equal(run1.succeeded, true);
    assert.equal(run1.runtimeUsed, 'runsc');
    assert.equal(run1.outputSha256, run2.outputSha256);
    assert.ok(capturedArgs.includes('--runtime=runsc'));
    assert.ok(capturedArgs.includes('--network'));
    assert.ok(capturedArgs.includes('none'));
    assert.equal(
      buildDockerRunscArgs({
        jobId: 'x',
        imageRef: 'alpine:3.20',
        command: ['id'],
        ramMbLimit: 256,
        cpuCoresLimit: 1,
        pidsLimit: 32,
        egressPolicy: denyPolicy,
        inDir: '/in',
        outDir: '/out',
      }).includes('--runtime=runsc'),
      true,
    );
  });
});
