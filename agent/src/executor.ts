import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ALLOWED_EXECUTABLES = new Set(['node', 'python3', 'python', 'echo']);
const MAX_OUTPUT_CHARS = 4096;

export interface JobFileEntry {
  fileName: string;
  bytes: Buffer;
}

export interface ExecutionResult {
  succeeded: boolean;
  exitCode: number;
  billableSeconds: number;
  outputSummary: string;
  outputFiles: JobFileEntry[];
  errorMessage?: string;
}

function appendBounded(current: string, chunk: string): string {
  const combined = current + chunk;
  if (combined.length <= MAX_OUTPUT_CHARS) {
    return combined;
  }
  return combined.slice(0, MAX_OUTPUT_CHARS);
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
 * Execute an allowlisted job command in an isolated temporary workspace directory
 * with stripped environment variables, optional input files, `out/` artifact collection,
 * and a hard timeout.
 */
export async function executeJobCommand(params: {
  jobId: string;
  command: string[];
  timeoutSec: number;
  workDir: string;
  inputFiles?: JobFileEntry[];
}): Promise<ExecutionResult> {
  const startMs = Date.now();
  const executable = params.command[0];
  const args = params.command.slice(1);

  if (!executable || !ALLOWED_EXECUTABLES.has(executable)) {
    return {
      succeeded: false,
      exitCode: 126,
      billableSeconds: 0,
      outputSummary: '',
      outputFiles: [],
      errorMessage: `Executable "${executable ?? ''}" is not in the worker allowlist`,
    };
  }

  const jobDir = path.join(params.workDir, params.jobId);
  const outDir = path.join(jobDir, 'out');
  await mkdir(outDir, { recursive: true });

  if (params.inputFiles) {
    for (const file of params.inputFiles) {
      const safeName = path.basename(file.fileName);
      await writeFile(path.join(jobDir, safeName), file.bytes);
    }
  }

  const sanitizedEnv: Record<string, string> = {
    PATH: process.env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: jobDir,
    TMPDIR: jobDir,
    COMPUTE_OUTPUT_DIR: outDir,
  };

  try {
    const execOutcome = await new Promise<{
      succeeded: boolean;
      exitCode: number;
      billableSeconds: number;
      outputSummary: string;
      errorMessage?: string;
    }>((resolve) => {
      const child = spawn(executable, args, {
        cwd: jobDir,
        env: sanitizedEnv,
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
        const billableSeconds = Math.max(1, Math.ceil((Date.now() - startMs) / 1000));
        resolve({
          succeeded: false,
          exitCode: 127,
          billableSeconds,
          outputSummary: stdout.trim(),
          errorMessage: err.message,
        });
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        const billableSeconds = Math.max(1, Math.ceil((Date.now() - startMs) / 1000));
        const exitCode = code ?? (timedOut ? 124 : 1);
        const succeeded = !timedOut && exitCode === 0;
        const summary = stdout.trim() || stderr.trim();
        const errorMessage = timedOut
          ? `Job exceeded ${params.timeoutSec}s execution timeout`
          : !succeeded
            ? stderr.trim() || `Process exited with code ${exitCode}`
            : undefined;

        resolve({
          succeeded,
          exitCode,
          billableSeconds,
          outputSummary: summary,
          ...(errorMessage !== undefined ? { errorMessage } : {}),
        });
      });
    });

    const outputFiles = await collectOutputFiles(outDir);
    return {
      ...execOutcome,
      outputFiles,
    };
  } finally {
    await rm(jobDir, { recursive: true, force: true });
  }
}
