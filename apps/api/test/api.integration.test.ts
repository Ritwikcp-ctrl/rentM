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
import { signPaymentWebhookPayload } from '../src/modules/billing/billing.router.js';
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
  const createdDiskLeaseIds: string[] = [];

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

    if (createdDiskLeaseIds.length > 0) {
      await prisma.ledgerEntry.deleteMany({
        where: { transaction: { diskLeaseId: { in: createdDiskLeaseIds } } },
      });
      await prisma.transaction.deleteMany({ where: { diskLeaseId: { in: createdDiskLeaseIds } } });
      await prisma.diskSliceLease.deleteMany({ where: { id: { in: createdDiskLeaseIds } } });
    }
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

    // 7. Reaper marks stale worker DEGRADED after 3 missed heartbeats
    await prisma.worker.update({
      where: { id: createWorker.body.data.worker.id },
      data: { lastHeartbeatAt: new Date(Date.now() - 120_000) },
    });
    const reap = await reapStaleWorkersAndLeases(45);
    assert.ok(reap.degradedWorkers >= 1);
  });

  it('runs the full disk-slice offer, escrow hold, provisioning, usage, quota guard, and termination settlement flow', async () => {
    const providerReg = await requestJson<{ accessToken: string; user: { id: string } }>(
      baseUrl,
      '/api/v1/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({
          email: `disk-prov-${runId}@example.test`,
          password: 'StrongPassword123!',
          displayName: 'Disk Provider',
          role: 'PROVIDER',
        }),
      },
    );
    assert.equal(providerReg.status, 201);
    const providerToken = providerReg.body.data.accessToken;
    createdUserIds.push(providerReg.body.data.user.id);

    const consumerReg = await requestJson<{ accessToken: string; user: { id: string } }>(
      baseUrl,
      '/api/v1/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({
          email: `disk-cons-${runId}@example.test`,
          password: 'StrongPassword123!',
          displayName: 'Disk Consumer',
          role: 'CONSUMER',
        }),
      },
    );
    assert.equal(consumerReg.status, 201);
    const consumerToken = consumerReg.body.data.accessToken;
    createdUserIds.push(consumerReg.body.data.user.id);

    const workerRes = await requestJson<{
      worker: { id: string };
      enrollmentToken: string;
    }>(baseUrl, '/api/v1/workers', {
      method: 'POST',
      headers: { authorization: `Bearer ${providerToken}` },
      body: JSON.stringify({ name: `disk-worker-${runId}` }),
    });
    assert.equal(workerRes.status, 201);

    const enroll = await requestJson<{ deviceId: string; deviceSecret: string }>(
      baseUrl,
      '/api/v1/workers/enroll',
      {
        method: 'POST',
        body: JSON.stringify({
          enrollmentToken: workerRes.body.data.enrollmentToken,
          hostname: 'storage-host',
          os: 'linux',
          arch: 'x64',
          agentVersion: '0.1.0',
        }),
      },
    );
    assert.equal(enroll.status, 200);
    const { deviceId, deviceSecret } = enroll.body.data;

    const hb = await requestJson<{ wgTunnelIp: string | null }>(
      baseUrl,
      '/api/v1/workers/heartbeat',
      {
        method: 'POST',
        headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
        body: JSON.stringify({
          status: 'ONLINE',
          wgPublicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
          wgTunnelIp: '10.42.0.15',
          hardware: {
            cpuModel: 'EPYC',
            cpuCores: 4,
            cpuThreads: 8,
            ramTotalMb: 16384,
            ramAvailableMb: 12000,
            diskTotalGb: 200,
            diskAvailableGb: 100,
          },
        }),
      },
    );
    assert.equal(hb.status, 200);
    assert.equal(hb.body.data.wgTunnelIp, '10.42.0.15');

    const diskOfferRes = await requestJson<{ id: string; diskGbAllocated: number }>(
      baseUrl,
      '/api/v1/disk/offers',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${providerToken}` },
        body: JSON.stringify({
          workerId: workerRes.body.data.worker.id,
          title: '10 GB Isolated ext4 Slice',
          diskGbAllocated: 10,
          pricePerHourCents: 100,
        }),
      },
    );
    assert.equal(diskOfferRes.status, 201);
    const diskOfferId = diskOfferRes.body.data.id;

    const browse = await requestJson<Array<{ id: string }>>(
      baseUrl,
      '/api/v1/disk/offers?minDiskGb=10',
    );
    assert.equal(browse.status, 200);
    assert.ok(browse.body.data.some((o) => o.id === diskOfferId));

    const dep = await requestJson<{ wallet: { availableCents: string } }>(
      baseUrl,
      '/api/v1/wallet/deposit',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${consumerToken}` },
        body: JSON.stringify({ amountCents: 2000, idempotencyKey: `disk-dep-${runId}` }),
      },
    );
    assert.equal(dep.status, 200);

    const leaseRes = await requestJson<{ id: string; status: string; quotaBytes: string }>(
      baseUrl,
      '/api/v1/disk/leases',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${consumerToken}` },
        body: JSON.stringify({
          offerId: diskOfferId,
          sizeGb: 10,
          durationSec: 3600,
          consumerPublicKey:
            'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockConsumerPublicKeyForApiTest consumer@rentm',
          maxBudgetCents: 500,
          idempotencyKey: `disk-lease-${runId}`,
        }),
      },
    );
    assert.equal(leaseRes.status, 201);
    assert.equal(leaseRes.body.data.status, 'PROVISIONING');
    const leaseId = leaseRes.body.data.id;
    createdDiskLeaseIds.push(leaseId);

    // Oversubscription past 10 GB must be rejected
    const overLease = await requestJson<{ id: string }>(baseUrl, '/api/v1/disk/leases', {
      method: 'POST',
      headers: { authorization: `Bearer ${consumerToken}` },
      body: JSON.stringify({
        offerId: diskOfferId,
        sizeGb: 1,
        durationSec: 3600,
        consumerPublicKey:
          'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockConsumerPublicKeyForApiTest consumer@rentm',
        maxBudgetCents: 100,
        idempotencyKey: `disk-lease-over-${runId}`,
      }),
    });
    assert.equal(overLease.status, 409);

    const pending = await requestJson<Array<{ leaseId: string; action: string; wgTunnelIp: string }>>(
      baseUrl,
      '/api/v1/disk/leases/worker/pending',
      { headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret } },
    );
    assert.equal(pending.status, 200);
    assert.equal(pending.body.data[0]?.leaseId, leaseId);
    assert.equal(pending.body.data[0]?.action, 'PROVISION');
    assert.equal(pending.body.data[0]?.wgTunnelIp, '10.42.0.15');

    const provisioned = await requestJson<{
      status: string;
      sftpHost: string;
      sftpPort: number;
    }>(baseUrl, `/api/v1/disk/leases/${leaseId}/provisioned`, {
      method: 'POST',
      headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
      body: JSON.stringify({
        succeeded: true,
        sftpHost: '10.42.0.15',
        sftpPort: 22200,
        sftpUsername: 'slice_user',
        sftpRemotePath: '/',
        loopbackPath: `/tmp/slices/${leaseId}/disk.img`,
        mountPath: `/tmp/slices/${leaseId}/mnt`,
      }),
    });
    assert.equal(provisioned.status, 200);
    assert.equal(provisioned.body.data.status, 'ACTIVE');
    assert.equal(provisioned.body.data.sftpHost, '10.42.0.15');

    const oneGb = String(1024 * 1024 * 1024);
    const usage = await requestJson<{ usedBytes: string }>(
      baseUrl,
      `/api/v1/disk/leases/${leaseId}/usage`,
      {
        method: 'POST',
        headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
        body: JSON.stringify({ usedBytes: oneGb }),
      },
    );
    assert.equal(usage.status, 200);
    assert.equal(usage.body.data.usedBytes, oneGb);

    const terminate = await requestJson<{ status: string }>(
      baseUrl,
      `/api/v1/disk/leases/${leaseId}/terminate`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${consumerToken}` },
      },
    );
    assert.equal(terminate.status, 200);
    assert.equal(terminate.body.data.status, 'RELEASING');

    const released = await requestJson<{ status: string; billingStatus: string }>(
      baseUrl,
      `/api/v1/disk/leases/${leaseId}/released`,
      {
        method: 'POST',
        headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
        body: JSON.stringify({ succeeded: true }),
      },
    );
    assert.equal(released.status, 200);
    assert.equal(released.body.data.status, 'TERMINATED');
    assert.equal(released.body.data.billingStatus, 'SETTLED');
  });

  it('enforces egress policy, Stripe/Razorpay webhook credits, 3-missed-heartbeat DEGRADED re-dispatch, and 2-provider deterministic verification', async () => {
    const config = loadConfig();

    const regUser = async (prefix: string, role: 'PROVIDER' | 'CONSUMER') => {
      const res = await requestJson<{ accessToken: string; user: { id: string } }>(
        baseUrl,
        '/api/v1/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            email: `${prefix}-${runId}@example.test`,
            password: 'StrongPassword123!',
            displayName: prefix,
            role,
          }),
        },
      );
      assert.equal(res.status, 201);
      createdUserIds.push(res.body.data.user.id);
      return res.body.data;
    };

    const provA = await regUser('batch-provA', 'PROVIDER');
    const provB = await regUser('batch-provB', 'PROVIDER');
    const cons = await regUser('batch-cons', 'CONSUMER');

    // 1. Prepaid credit checkout + signed webhook deposit
    const checkout = await requestJson<{ checkoutId: string; provider: string }>(
      baseUrl,
      '/api/v1/wallet/checkout',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${cons.accessToken}` },
        body: JSON.stringify({
          provider: 'STRIPE',
          amountCents: 5000,
          idempotencyKey: `chk-${runId}`,
        }),
      },
    );
    assert.equal(checkout.status, 201);
    assert.equal(checkout.body.data.provider, 'STRIPE');

    const webhookPayload = {
      provider: 'STRIPE' as const,
      eventId: `evt_${runId}_001`,
      userId: cons.user.id,
      amountCents: 5000,
      status: 'succeeded' as const,
    };
    const badWebhook = await requestJson(baseUrl, '/api/v1/wallet/webhook', {
      method: 'POST',
      headers: { 'x-payment-signature': '00'.repeat(32) },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(badWebhook.status, 401);

    const sig = signPaymentWebhookPayload(
      JSON.stringify(webhookPayload),
      config.paymentWebhookSecret,
    );
    const okWebhook = await requestJson<{ wallet: { availableCents: string } }>(
      baseUrl,
      '/api/v1/wallet/webhook',
      {
        method: 'POST',
        headers: { 'x-payment-signature': sig },
        body: JSON.stringify(webhookPayload),
      },
    );
    assert.equal(okWebhook.status, 200);
    assert.equal(okWebhook.body.data.wallet.availableCents, '5000');

    // 2. Enroll 2 distinct workers with gVisor capability
    const setupWorker = async (token: string, name: string) => {
      const w = await requestJson<{ worker: { id: string }; enrollmentToken: string }>(
        baseUrl,
        '/api/v1/workers',
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({ name }),
        },
      );
      assert.equal(w.status, 201);

      const en = await requestJson<{ deviceId: string; deviceSecret: string }>(
        baseUrl,
        '/api/v1/workers/enroll',
        {
          method: 'POST',
          body: JSON.stringify({
            enrollmentToken: w.body.data.enrollmentToken,
            hostname: name,
            os: 'linux',
            arch: 'x64',
            agentVersion: '0.1.0',
          }),
        },
      );
      assert.equal(en.status, 200);

      const hb = await requestJson(baseUrl, '/api/v1/workers/heartbeat', {
        method: 'POST',
        headers: {
          'x-device-id': en.body.data.deviceId,
          'x-device-secret': en.body.data.deviceSecret,
        },
        body: JSON.stringify({
          status: 'ONLINE',
          hardware: {
            cpuModel: 'EPYC',
            cpuCores: 4,
            cpuThreads: 8,
            ramTotalMb: 8192,
            ramAvailableMb: 6144,
            diskTotalGb: 100,
            diskAvailableGb: 80,
            runtimeVersion: 'runsc-2025',
            supportsGvisor: true,
          },
        }),
      });
      assert.equal(hb.status, 200);

      const off = await requestJson<{ id: string }>(baseUrl, '/api/v1/offers', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          workerId: w.body.data.worker.id,
          title: `${name} CPU Slice`,
          cpuCoresAllocated: 4,
          ramMbAllocated: 4096,
          diskGbAllocated: 20,
          gpuCountAllocated: 0,
          pricePerHourCents: 200,
        }),
      });
      assert.equal(off.status, 201);
      return { workerId: w.body.data.worker.id, ...en.body.data, offerId: off.body.data.id };
    };

    const workerA = await setupWorker(provA.accessToken, `worker-a-${runId}`);
    const workerB = await setupWorker(provB.accessToken, `worker-b-${runId}`);

    // 3. Reject non-empty egress allowlist on OFFLINE_BATCH
    const badEgress = await requestJson(baseUrl, '/api/v1/jobs', {
      method: 'POST',
      headers: { authorization: `Bearer ${cons.accessToken}` },
      body: JSON.stringify({
        jobType: 'OFFLINE_BATCH',
        imageRef: 'alpine:3.20',
        command: ['wget', 'https://evil.test'],
        egressAllowlist: ['evil.test'],
        cpuCoresLimit: 1,
        ramMbLimit: 256,
        diskGbLimit: 1,
        maxBudgetCents: 100,
        idempotencyKey: `bad-egress-${runId}`,
      }),
    });
    assert.equal(badEgress.status, 400);

    // 4. Submit job -> Worker A claims -> Worker A misses 3 heartbeats -> DEGRADED -> Worker B completes
    const redispatchJob = await requestJson<{ id: string }>(baseUrl, '/api/v1/jobs', {
      method: 'POST',
      headers: { authorization: `Bearer ${cons.accessToken}` },
      body: JSON.stringify({
        jobType: 'OFFLINE_BATCH',
        imageRef: 'alpine:3.20',
        command: ['echo', 'redispatch-ok'],
        cpuCoresLimit: 1,
        ramMbLimit: 256,
        diskGbLimit: 1,
        maxBudgetCents: 200,
        idempotencyKey: `redisp-${runId}`,
      }),
    });
    assert.equal(redispatchJob.status, 201);
    const redispJobId = redispatchJob.body.data.id;
    createdJobIds.push(redispJobId);

    const claimA = await requestJson<{ job: { id: string }; assignment: { id: string } }>(
      baseUrl,
      '/api/v1/jobs/claim',
      {
        method: 'POST',
        headers: { 'x-device-id': workerA.deviceId, 'x-device-secret': workerA.deviceSecret },
      },
    );
    assert.equal(claimA.status, 200);
    assert.equal(claimA.body.data.job.id, redispJobId);

    // Simulate 3 missed 15s heartbeats (50s elapsed)
    await prisma.worker.update({
      where: { id: workerA.workerId },
      data: { lastHeartbeatAt: new Date(Date.now() - 50_000) },
    });
    const reapRes = await reapStaleWorkersAndLeases(45, new Date(), 15, 3);
    assert.ok(reapRes.degradedWorkers >= 1);
    assert.ok(reapRes.requeuedJobs >= 1);

    const degradedWorker = await prisma.worker.findUniqueOrThrow({
      where: { id: workerA.workerId },
    });
    assert.equal(degradedWorker.status, 'DEGRADED');
    assert.ok(degradedWorker.missedHeartbeats >= 3);

    const claimB = await requestJson<{
      job: { id: string };
      assignment: { id: string; fencingToken: number };
    }>(baseUrl, '/api/v1/jobs/claim', {
      method: 'POST',
      headers: { 'x-device-id': workerB.deviceId, 'x-device-secret': workerB.deviceSecret },
    });
    assert.equal(claimB.status, 200);
    assert.equal(claimB.body.data.job.id, redispJobId);
    assert.equal(claimB.body.data.assignment.fencingToken, 2);

    const completeB = await requestJson<{ job: { status: string } }>(
      baseUrl,
      `/api/v1/jobs/${redispJobId}/complete`,
      {
        method: 'POST',
        headers: { 'x-device-id': workerB.deviceId, 'x-device-secret': workerB.deviceSecret },
        body: JSON.stringify({
          assignmentId: claimB.body.data.assignment.id,
          fencingToken: 2,
          succeeded: true,
          exitCode: 0,
          billableSeconds: 10,
          runtimeUsed: 'runsc',
          outputSummary: 'redispatch-ok',
        }),
      },
    );
    assert.equal(completeB.status, 200);
    assert.equal(completeB.body.data.job.status, 'COMPLETED');

    // Recover Worker A via heartbeat before testing 2-provider redundant execution
    await requestJson(baseUrl, '/api/v1/workers/heartbeat', {
      method: 'POST',
      headers: { 'x-device-id': workerA.deviceId, 'x-device-secret': workerA.deviceSecret },
      body: JSON.stringify({ status: 'ONLINE' }),
    });

    // 5. Redundant execution (2 providers) — matching output hashes verify & settle
    const detJob = await requestJson<{ id: string; redundancyCount: number }>(
      baseUrl,
      '/api/v1/jobs',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${cons.accessToken}` },
        body: JSON.stringify({
          jobType: 'DETERMINISTIC_COMPUTE',
          imageRef: 'alpine:3.20',
          command: ['sh', '-c', 'echo deterministic'],
          cpuCoresLimit: 1,
          ramMbLimit: 256,
          diskGbLimit: 1,
          deterministic: true,
          maxBudgetCents: 400,
          idempotencyKey: `det-match-${runId}`,
        }),
      },
    );
    assert.equal(detJob.status, 201);
    assert.equal(detJob.body.data.redundancyCount, 2);
    const detJobId = detJob.body.data.id;
    createdJobIds.push(detJobId);

    const detClaimA = await requestJson<{
      job: { id: string };
      assignment: { id: string; fencingToken: number };
    }>(baseUrl, '/api/v1/jobs/claim', {
      method: 'POST',
      headers: { 'x-device-id': workerA.deviceId, 'x-device-secret': workerA.deviceSecret },
    });
    const detClaimB = await requestJson<{
      job: { id: string };
      assignment: { id: string; fencingToken: number };
    }>(baseUrl, '/api/v1/jobs/claim', {
      method: 'POST',
      headers: { 'x-device-id': workerB.deviceId, 'x-device-secret': workerB.deviceSecret },
    });
    assert.equal(detClaimA.body.data.job.id, detJobId);
    assert.equal(detClaimB.body.data.job.id, detJobId);

    const matchingSha = 'a'.repeat(64);
    const detCompA = await requestJson<{
      job: { status: string };
      settlement: null | { grossAmountCents: string };
    }>(baseUrl, `/api/v1/jobs/${detJobId}/complete`, {
      method: 'POST',
      headers: { 'x-device-id': workerA.deviceId, 'x-device-secret': workerA.deviceSecret },
      body: JSON.stringify({
        assignmentId: detClaimA.body.data.assignment.id,
        fencingToken: detClaimA.body.data.assignment.fencingToken,
        succeeded: true,
        exitCode: 0,
        billableSeconds: 1800,
        outputSha256: matchingSha,
        runtimeUsed: 'runsc',
      }),
    });
    assert.equal(detCompA.status, 200);
    assert.equal(detCompA.body.data.settlement, null);

    const detCompB = await requestJson<{
      job: { status: string; verifiedOutputSha256: string };
      settlement: { grossAmountCents: string; providerNetCents: string };
    }>(baseUrl, `/api/v1/jobs/${detJobId}/complete`, {
      method: 'POST',
      headers: { 'x-device-id': workerB.deviceId, 'x-device-secret': workerB.deviceSecret },
      body: JSON.stringify({
        assignmentId: detClaimB.body.data.assignment.id,
        fencingToken: detClaimB.body.data.assignment.fencingToken,
        succeeded: true,
        exitCode: 0,
        billableSeconds: 1800,
        outputSha256: matchingSha,
        runtimeUsed: 'runsc',
      }),
    });
    assert.equal(detCompB.status, 200);
    assert.equal(detCompB.body.data.job.status, 'COMPLETED');
    assert.equal(detCompB.body.data.job.verifiedOutputSha256, matchingSha);
    assert.ok(BigInt(detCompB.body.data.settlement.providerNetCents) > 0n);

    // 6. Redundant execution — mismatched output hashes fail and refund consumer
    const misJob = await requestJson<{ id: string }>(baseUrl, '/api/v1/jobs', {
      method: 'POST',
      headers: { authorization: `Bearer ${cons.accessToken}` },
      body: JSON.stringify({
        jobType: 'DETERMINISTIC_COMPUTE',
        imageRef: 'alpine:3.20',
        command: ['sh', '-c', 'date +%s%N'],
        cpuCoresLimit: 1,
        ramMbLimit: 256,
        diskGbLimit: 1,
        deterministic: true,
        maxBudgetCents: 300,
        idempotencyKey: `det-mismatch-${runId}`,
      }),
    });
    assert.equal(misJob.status, 201);
    const misJobId = misJob.body.data.id;
    createdJobIds.push(misJobId);

    const misClaimA = await requestJson<{ assignment: { id: string; fencingToken: number } }>(
      baseUrl,
      '/api/v1/jobs/claim',
      {
        method: 'POST',
        headers: { 'x-device-id': workerA.deviceId, 'x-device-secret': workerA.deviceSecret },
      },
    );
    const misClaimB = await requestJson<{ assignment: { id: string; fencingToken: number } }>(
      baseUrl,
      '/api/v1/jobs/claim',
      {
        method: 'POST',
        headers: { 'x-device-id': workerB.deviceId, 'x-device-secret': workerB.deviceSecret },
      },
    );

    await requestJson(baseUrl, `/api/v1/jobs/${misJobId}/complete`, {
      method: 'POST',
      headers: { 'x-device-id': workerA.deviceId, 'x-device-secret': workerA.deviceSecret },
      body: JSON.stringify({
        assignmentId: misClaimA.body.data.assignment.id,
        fencingToken: misClaimA.body.data.assignment.fencingToken,
        succeeded: true,
        exitCode: 0,
        billableSeconds: 10,
        outputSha256: 'b'.repeat(64),
        runtimeUsed: 'runsc',
      }),
    });
    const misFinal = await requestJson<{
      job: { status: string; errorMessage: string };
      settlement: { refundCents: string };
    }>(baseUrl, `/api/v1/jobs/${misJobId}/complete`, {
      method: 'POST',
      headers: { 'x-device-id': workerB.deviceId, 'x-device-secret': workerB.deviceSecret },
      body: JSON.stringify({
        assignmentId: misClaimB.body.data.assignment.id,
        fencingToken: misClaimB.body.data.assignment.fencingToken,
        succeeded: true,
        exitCode: 0,
        billableSeconds: 10,
        outputSha256: 'c'.repeat(64),
        runtimeUsed: 'runsc',
      }),
    });
    assert.equal(misFinal.status, 200);
    assert.equal(misFinal.body.data.job.status, 'FAILED');
    assert.match(misFinal.body.data.job.errorMessage, /mismatch/i);
    assert.equal(misFinal.body.data.settlement.refundCents, '300');
  });
});
