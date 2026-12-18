import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { disconnectPrisma, prisma } from '@compute/db';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { reapStaleWorkersAndLeases } from '../src/modules/scheduler/reaper.js';

interface JsonEnvelope<T> {
  data: T;
  error?: { code: string; message: string };
}

async function requestJson<T>(
  baseUrl: string,
  routePath: string,
  init: RequestInit = {},
): Promise<{ status: number; body: JsonEnvelope<T> }> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const body = (await res.json()) as JsonEnvelope<T>;
  return { status: res.status, body };
}

describe('@compute/api end-to-end integration', () => {
  const runId = randomUUID().slice(0, 8);
  let server: Server;
  let baseUrl = '';
  let tempStorageDir = '';
  const createdUserIds: string[] = [];
  const createdJobIds: string[] = [];

  before(async () => {
    tempStorageDir = await mkdtemp(path.join(os.tmpdir(), 'compute-api-storage-'));
    const app = createApp({
      ...loadConfig(),
      artifactsDir: tempStorageDir,
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });

    if (createdJobIds.length > 0) {
      await prisma.ledgerEntry.deleteMany({
        where: { transaction: { jobId: { in: createdJobIds } } },
      });
      await prisma.transaction.deleteMany({ where: { jobId: { in: createdJobIds } } });
      await prisma.jobBillingRecord.deleteMany({ where: { jobId: { in: createdJobIds } } });
      await prisma.jobAssignment.deleteMany({ where: { jobId: { in: createdJobIds } } });
      await prisma.jobArtifact.deleteMany({ where: { jobId: { in: createdJobIds } } });
      await prisma.job.deleteMany({ where: { id: { in: createdJobIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.ledgerEntry.deleteMany({
        where: { wallet: { userId: { in: createdUserIds } } },
      });
      await prisma.transaction.deleteMany({
        where: { wallet: { userId: { in: createdUserIds } } },
      });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }

    if (tempStorageDir) {
      await rm(tempStorageDir, { recursive: true, force: true });
    }
    await disconnectPrisma();
  });

  it('runs the full provider, worker, marketplace, artifacts, cancel, billing, and reaper lifecycle', async () => {
    const health = await requestJson<{ status: string; database: string }>(baseUrl, '/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.data.status, 'ok');

    // 1. Register Provider & Consumer
    const providerReg = await requestJson<{
      accessToken: string;
      user: { id: string; providerProfileId: string | null };
    }>(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: `provider-${runId}@example.test`,
        password: 'StrongPassword123!',
        displayName: 'Provider One',
        role: 'PROVIDER',
        organizationName: 'Compute Node Ops',
      }),
    });
    assert.equal(providerReg.status, 201);
    const providerToken = providerReg.body.data.accessToken;
    createdUserIds.push(providerReg.body.data.user.id);

    const consumerReg = await requestJson<{
      accessToken: string;
      user: { id: string; consumerProfileId: string | null };
    }>(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: `consumer-${runId}@example.test`,
        password: 'StrongPassword123!',
        displayName: 'Consumer One',
        role: 'CONSUMER',
      }),
    });
    assert.equal(consumerReg.status, 201);
    const consumerToken = consumerReg.body.data.accessToken;
    createdUserIds.push(consumerReg.body.data.user.id);

    // 2. Register Worker, Enroll Agent & Send Heartbeat with hardware
    const createWorker = await requestJson<{
      worker: { id: string; status: string };
      enrollmentToken: string;
    }>(baseUrl, '/api/v1/workers', {
      method: 'POST',
      headers: { authorization: `Bearer ${providerToken}` },
      body: JSON.stringify({ name: `worker-${runId}` }),
    });
    assert.equal(createWorker.status, 201);

    const enroll = await requestJson<{
      worker: { id: string; status: string };
      deviceId: string;
      deviceSecret: string;
    }>(baseUrl, '/api/v1/workers/enroll', {
      method: 'POST',
      body: JSON.stringify({
        enrollmentToken: createWorker.body.data.enrollmentToken,
        hostname: 'kali-node',
        os: 'linux',
        arch: 'amd64',
        agentVersion: '0.1.0',
      }),
    });
    assert.equal(enroll.status, 200);
    const { deviceId, deviceSecret } = enroll.body.data;

    const heartbeat = await requestJson<{ id: string; status: string }>(
      baseUrl,
      '/api/v1/workers/heartbeat',
      {
        method: 'POST',
        headers: {
          'x-device-id': deviceId,
          'x-device-secret': deviceSecret,
        },
        body: JSON.stringify({
          status: 'ONLINE',
          hardware: {
            cpuModel: 'Ryzen 9',
            cpuCores: 8,
            cpuThreads: 16,
            ramTotalMb: 32768,
            ramAvailableMb: 24576,
            diskTotalGb: 500,
            diskAvailableGb: 300,
            gpuCount: 1,
            gpuModel: 'RTX 4090',
            gpuVramMb: 24576,
            runtimeVersion: 'node-20',
          },
        }),
      },
    );
    assert.equal(heartbeat.status, 200);

    const workersList = await requestJson<Array<{ id: string; hardwareSpec: { gpuCount: number } }>>(
      baseUrl,
      '/api/v1/workers',
      { headers: { authorization: `Bearer ${providerToken}` } },
    );
    assert.equal(workersList.status, 200);
    assert.equal(workersList.body.data[0]?.hardwareSpec.gpuCount, 1);

    // 3. Publish Offer, List Mine, Patch, & Browse Marketplace
    const offerRes = await requestJson<{ id: string; pricePerHourCents: number }>(
      baseUrl,
      '/api/v1/offers',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${providerToken}` },
        body: JSON.stringify({
          workerId: createWorker.body.data.worker.id,
          title: 'Fast GPU Node',
          cpuCoresAllocated: 4,
          ramMbAllocated: 8192,
          diskGbAllocated: 50,
          gpuCountAllocated: 1,
          pricePerHourCents: 400,
        }),
      },
    );
    assert.equal(offerRes.status, 201);
    const offerId = offerRes.body.data.id;

    const myOffers = await requestJson<Array<{ id: string }>>(baseUrl, '/api/v1/offers/mine', {
      headers: { authorization: `Bearer ${providerToken}` },
    });
    assert.equal(myOffers.status, 200);
    assert.ok(myOffers.body.data.some((o) => o.id === offerId));

    const browseRes = await requestJson<Array<{ id: string }>>(
      baseUrl,
      '/api/v1/offers?minCpuCores=4&minGpuCount=1&maxPricePerHourCents=500',
    );
    assert.equal(browseRes.status, 200);
    assert.ok(browseRes.body.data.some((o) => o.id === offerId));

    // 4. Consumer Deposits Funds, Submits Job, Uploads Input Artifact
    const deposit1 = await requestJson<{ wallet: { availableCents: string } }>(
      baseUrl,
      '/api/v1/wallet/deposit',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${consumerToken}` },
        body: JSON.stringify({ amountCents: 2000, idempotencyKey: `dep-${runId}` }),
      },
    );
    assert.equal(deposit1.status, 200);

    const jobRes = await requestJson<{ id: string; status: string }>(baseUrl, '/api/v1/jobs', {
      method: 'POST',
      headers: { authorization: `Bearer ${consumerToken}` },
      body: JSON.stringify({
        offerId,
        imageRef: 'node:20-alpine',
        command: ['node', '-e', 'console.log("hello")'],
        cpuCoresLimit: 2,
        ramMbLimit: 1024,
        diskGbLimit: 10,
        maxBudgetCents: 1000,
        idempotencyKey: `job-${runId}`,
      }),
    });
    assert.equal(jobRes.status, 201);
    const jobId = jobRes.body.data.id;
    createdJobIds.push(jobId);

    const uploadInput = await requestJson<{ id: string; kind: string }>(
      baseUrl,
      `/api/v1/jobs/${jobId}/artifacts`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${consumerToken}` },
        body: JSON.stringify({
          fileName: 'input.txt',
          contentType: 'text/plain',
          contentBase64: Buffer.from('hello-input', 'utf8').toString('base64'),
        }),
      },
    );
    assert.equal(uploadInput.status, 201);
    assert.equal(uploadInput.body.data.kind, 'INPUT');

    // 5. Worker Claims Job, Reads Input, Uploads Output & Completes With OutputSummary
    const claimRes = await requestJson<{
      job: { id: string };
      assignment: { id: string; fencingToken: number };
    }>(baseUrl, '/api/v1/jobs/claim', {
      method: 'POST',
      headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
    });
    assert.equal(claimRes.status, 200);

    const workerArtifacts = await requestJson<Array<{ id: string; fileName: string }>>(
      baseUrl,
      `/api/v1/jobs/${jobId}/worker-artifacts`,
      { headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret } },
    );
    assert.equal(workerArtifacts.status, 200);
    assert.equal(workerArtifacts.body.data[0]?.fileName, 'input.txt');

    const dlInput = await fetch(
      `${baseUrl}/api/v1/jobs/${jobId}/worker-artifacts/${uploadInput.body.data.id}/download`,
      { headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret } },
    );
    assert.equal(dlInput.status, 200);
    assert.equal(await dlInput.text(), 'hello-input');

    const uploadOutput = await requestJson<{ id: string; kind: string }>(
      baseUrl,
      `/api/v1/jobs/${jobId}/worker-artifacts`,
      {
        method: 'POST',
        headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
        body: JSON.stringify({
          fileName: 'result.json',
          contentType: 'application/json',
          contentBase64: Buffer.from('{"answer":42}', 'utf8').toString('base64'),
        }),
      },
    );
    assert.equal(uploadOutput.status, 201);

    const completeRes = await requestJson<{
      job: { status: string; outputSummary: string | null };
      settlement: { grossAmountCents: string };
    }>(baseUrl, `/api/v1/jobs/${jobId}/complete`, {
      method: 'POST',
      headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
      body: JSON.stringify({
        assignmentId: claimRes.body.data.assignment.id,
        fencingToken: 1,
        succeeded: true,
        exitCode: 0,
        billableSeconds: 1800,
        outputSummary: 'hello',
      }),
    });
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.data.job.outputSummary, 'hello');

    const jobDetail = await requestJson<{
      outputSummary: string | null;
      artifacts: Array<{ id: string; kind: string; fileName: string }>;
    }>(baseUrl, `/api/v1/jobs/${jobId}`, {
      headers: { authorization: `Bearer ${consumerToken}` },
    });
    assert.equal(jobDetail.status, 200);
    assert.equal(jobDetail.body.data.outputSummary, 'hello');
    assert.ok(jobDetail.body.data.artifacts.some((a) => a.kind === 'LOG'));
    assert.ok(jobDetail.body.data.artifacts.some((a) => a.kind === 'OUTPUT'));

    const dlOutput = await fetch(
      `${baseUrl}/api/v1/jobs/${jobId}/artifacts/${uploadOutput.body.data.id}/download`,
      { headers: { authorization: `Bearer ${consumerToken}` } },
    );
    assert.equal(dlOutput.status, 200);
    assert.equal(await dlOutput.text(), '{"answer":42}');

    // 6. Cancel a queued job and verify full escrow refund
    const cancelJobRes = await requestJson<{ id: string }>(baseUrl, '/api/v1/jobs', {
      method: 'POST',
      headers: { authorization: `Bearer ${consumerToken}` },
      body: JSON.stringify({
        offerId,
        imageRef: 'node:20-alpine',
        command: ['echo', 'cancel-me'],
        cpuCoresLimit: 1,
        ramMbLimit: 512,
        diskGbLimit: 5,
        maxBudgetCents: 500,
        idempotencyKey: `job-cancel-${runId}`,
      }),
    });
    assert.equal(cancelJobRes.status, 201);
    createdJobIds.push(cancelJobRes.body.data.id);

    const cancelled = await requestJson<{ status: string }>(
      baseUrl,
      `/api/v1/jobs/${cancelJobRes.body.data.id}/cancel`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${consumerToken}` },
      },
    );
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.status, 'CANCELLED');

    const walletFinal = await requestJson<{ availableCents: string; heldCents: string }>(
      baseUrl,
      '/api/v1/wallet',
      { headers: { authorization: `Bearer ${consumerToken}` } },
    );
    assert.equal(walletFinal.body.data.availableCents, '1800');
    assert.equal(walletFinal.body.data.heldCents, '0');

    // 7. Reaper marks stale worker OFFLINE
    await prisma.worker.update({
      where: { id: createWorker.body.data.worker.id },
      data: { lastHeartbeatAt: new Date(Date.now() - 120_000) },
    });
    const reap = await reapStaleWorkersAndLeases(45);
    assert.ok(reap.offlinedWorkers >= 1);
  });
});
