import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { hardwareSpecInputSchema } from '@compute/validation';
import { loadCredentials, saveCredentials } from '../src/credentials.js';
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
        heartbeatIntervalSec: 15,
        pollIntervalSec: 5,
        enrollmentToken: 'tok-abc-123456789012345',
        agentVersion: '0.1.0',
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
});
