import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import {
  ArtifactKind,
  ArtifactStatus,
  AssignmentStatus,
  BillingStatus,
  DiskSliceStatus,
  JobStatus,
  LedgerAccountType,
  LedgerEntryDirection,
  OfferStatus,
  Prisma,
  TransactionStatus,
  TransactionType,
  UserRole,
  WorkerStatus,
  createPrismaClient,
} from '../src/index.js';

const prisma = createPrismaClient();

function assertPresent<T>(value: T | null | undefined, message: string): asserts value is T {
  if (value === null || value === undefined) {
    assert.fail(message);
  }
}

describe('@compute/db Prisma ORM (SQLite) integration', () => {
  const runId = randomUUID().slice(0, 8);
  const createdUserIds: string[] = [];
  let createdJobId: string | null = null;
  let createdTransactionId: string | null = null;

  before(async () => {
    await prisma.$connect();
  });

  after(async () => {
    // Delete restricted billing/job records before cascading users.
    if (createdTransactionId) {
      await prisma.ledgerEntry.deleteMany({ where: { transactionId: createdTransactionId } });
      await prisma.transaction.deleteMany({ where: { id: createdTransactionId } });
    }
    if (createdJobId) {
      await prisma.jobBillingRecord.deleteMany({ where: { jobId: createdJobId } });
      await prisma.jobAssignment.deleteMany({ where: { jobId: createdJobId } });
      await prisma.jobArtifact.deleteMany({ where: { jobId: createdJobId } });
      await prisma.job.deleteMany({ where: { id: createdJobId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.diskSliceLease.deleteMany({
        where: { worker: { provider: { userId: { in: createdUserIds } } } },
      });
      await prisma.diskOffer.deleteMany({
        where: { worker: { provider: { userId: { in: createdUserIds } } } },
      });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('connects via Prisma ORM and runs raw SQLite health check', async () => {
    const rows = await prisma.$queryRaw<Array<{ ok: number | bigint; sqlite_version: string }>>`
      SELECT 1 AS ok, sqlite_version() AS sqlite_version
    `;
    const first = rows[0];
    assertPresent(first, 'Expected a row from SQLite');
    assert.equal(Number(first.ok), 1);
    assert.match(first.sqlite_version, /^\d+\.\d+/);
  });

  it('persists provider, worker, offer, job, fencing assignment, artifacts, and double-entry billing', async () => {
    const providerUser = await prisma.user.create({
      data: {
        email: `provider-${runId}@example.test`,
        passwordHash: 'argon2id$test-hash-provider',
        displayName: 'Test Provider',
        role: UserRole.PROVIDER,
        providerProfile: {
          create: {
            organizationName: 'Test Node Labs',
            isVerified: true,
          },
        },
        wallet: {
          create: {
            currency: 'USD',
            availableCents: 0n,
            heldCents: 0n,
          },
        },
      },
      include: {
        providerProfile: true,
        wallet: true,
      },
    });
    createdUserIds.push(providerUser.id);
    assertPresent(providerUser.providerProfile, 'Expected providerProfile');
    assertPresent(providerUser.wallet, 'Expected provider wallet');

    const consumerUser = await prisma.user.create({
      data: {
        email: `consumer-${runId}@example.test`,
        passwordHash: 'argon2id$test-hash-consumer',
        displayName: 'Test Consumer',
        role: UserRole.CONSUMER,
        consumerProfile: {
          create: {
            organizationName: 'Test AI Consumer',
            defaultMaxHourlyCents: 500,
          },
        },
        wallet: {
          create: {
            currency: 'USD',
            availableCents: 10000n,
            heldCents: 0n,
          },
        },
      },
      include: {
        consumerProfile: true,
        wallet: true,
      },
    });
    createdUserIds.push(consumerUser.id);
    assertPresent(consumerUser.consumerProfile, 'Expected consumerProfile');
    assertPresent(consumerUser.wallet, 'Expected consumer wallet');
    const consumerWallet = consumerUser.wallet;

    const worker = await prisma.worker.create({
      data: {
        providerId: providerUser.providerProfile.id,
        name: `worker-${runId}`,
        hostname: 'node-01.local',
        os: 'linux',
        arch: 'amd64',
        agentVersion: '0.1.0',
        status: WorkerStatus.ONLINE,
        lastHeartbeatAt: new Date(),
        enrolledAt: new Date(),
        deviceCredential: {
          create: {
            deviceId: `dev-${runId}`,
            secretHash: `sha256-${runId}`,
          },
        },
        hardwareSpec: {
          create: {
            cpuModel: 'AMD EPYC 7763',
            cpuCores: 8,
            cpuThreads: 16,
            ramTotalMb: 32768,
            ramAvailableMb: 28672,
            diskTotalGb: 500,
            diskAvailableGb: 420,
            gpuCount: 1,
            gpuModel: 'NVIDIA RTX 4090',
            gpuVramMb: 24576,
            runtimeVersion: 'node-20 / python-3.12',
            supportsNvidiaRuntime: true,
          },
        },
        resourceOffers: {
          create: {
            title: 'RTX 4090 Worker Node',
            cpuCoresAllocated: 4,
            ramMbAllocated: 16384,
            diskGbAllocated: 100,
            gpuCountAllocated: 1,
            pricePerHourCents: 250,
            status: OfferStatus.ACTIVE,
          },
        },
      },
      include: {
        deviceCredential: true,
        hardwareSpec: true,
        resourceOffers: true,
      },
    });

    const offer = worker.resourceOffers[0];
    assertPresent(worker.deviceCredential, 'Expected deviceCredential');
    assertPresent(worker.hardwareSpec, 'Expected hardwareSpec');
    assertPresent(offer, 'Expected resource offer');

    const job = await prisma.job.create({
      data: {
        consumerId: consumerUser.consumerProfile.id,
        offerId: offer.id,
        status: JobStatus.ASSIGNED,
        imageRef: 'python:3.12-slim@sha256:0000000000000000000000000000000000000000000000000000000000000000',
        command: ['python3', '-c', 'print("ok")'],
        cpuCoresLimit: 4,
        ramMbLimit: 16384,
        diskGbLimit: 50,
        gpuCountLimit: 1,
        timeoutSec: 1800,
        maxBudgetCents: 1000n,
        queuedAt: new Date(),
        assignments: {
          create: {
            workerId: worker.id,
            fencingToken: 1,
            status: AssignmentStatus.LEASED,
            leaseExpiresAt: new Date(Date.now() + 60_000),
            claimedAt: new Date(),
          },
        },
        artifacts: {
          create: {
            kind: ArtifactKind.INPUT,
            status: ArtifactStatus.UPLOADED,
            objectKey: `jobs/${runId}/input.tar.gz`,
            bucket: 'local-storage',
            fileName: 'input.tar.gz',
            sizeBytes: 1024n,
          },
        },
        billingRecord: {
          create: {
            heldAmountCents: 1000n,
            hourlyRateCents: offer.pricePerHourCents,
            status: BillingStatus.HELD,
          },
        },
      },
      include: {
        assignments: true,
        artifacts: true,
        billingRecord: true,
      },
    });
    createdJobId = job.id;

    assert.equal(job.assignments.length, 1);
    assert.equal(job.artifacts.length, 1);
    assert.equal(job.billingRecord?.heldAmountCents, 1000n);

    // Verify fencing token uniqueness per job
    await assert.rejects(
      () =>
        prisma.jobAssignment.create({
          data: {
            jobId: job.id,
            workerId: worker.id,
            fencingToken: 1,
            status: AssignmentStatus.OFFERED,
            leaseExpiresAt: new Date(Date.now() + 60_000),
          },
        }),
      (err: unknown) =>
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002',
    );

    // Verify double-entry escrow hold transaction + ledger entries + idempotency key
    const entryGroupId = randomUUID();
    const idempotencyKey = `escrow-${runId}`;
    const tx = await prisma.$transaction(async (db) => {
      const updatedWallet = await db.wallet.update({
        where: { id: consumerWallet.id },
        data: {
          availableCents: { decrement: 1000n },
          heldCents: { increment: 1000n },
        },
      });

      return db.transaction.create({
        data: {
          walletId: updatedWallet.id,
          jobId: job.id,
          type: TransactionType.ESCROW_HOLD,
          status: TransactionStatus.COMPLETED,
          amountCents: 1000n,
          balanceAfterCents: updatedWallet.availableCents,
          idempotencyKey,
          description: 'Hold max budget for job execution',
          ledgerEntries: {
            createMany: {
              data: [
                {
                  walletId: updatedWallet.id,
                  accountType: LedgerAccountType.CONSUMER_AVAILABLE,
                  direction: LedgerEntryDirection.DEBIT,
                  amountCents: 1000n,
                  entryGroupId,
                },
                {
                  walletId: updatedWallet.id,
                  accountType: LedgerAccountType.CONSUMER_ESCROW,
                  direction: LedgerEntryDirection.CREDIT,
                  amountCents: 1000n,
                  entryGroupId,
                },
              ],
            },
          },
        },
        include: {
          ledgerEntries: true,
        },
      });
    });
    createdTransactionId = tx.id;

    assert.equal(tx.balanceAfterCents, 9000n);
    assert.equal(tx.ledgerEntries.length, 2);

    const debitSum = tx.ledgerEntries
      .filter((entry) => entry.direction === LedgerEntryDirection.DEBIT)
      .reduce((sum, entry) => sum + entry.amountCents, 0n);
    const creditSum = tx.ledgerEntries
      .filter((entry) => entry.direction === LedgerEntryDirection.CREDIT)
      .reduce((sum, entry) => sum + entry.amountCents, 0n);
    assert.equal(debitSum, creditSum);

    // Duplicate idempotencyKey must fail
    await assert.rejects(
      () =>
        prisma.transaction.create({
          data: {
            walletId: consumerWallet.id,
            type: TransactionType.ESCROW_HOLD,
            status: TransactionStatus.COMPLETED,
            amountCents: 1000n,
            balanceAfterCents: 8000n,
            idempotencyKey,
          },
        }),
      (err: unknown) =>
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002',
    );

    // Verify DiskOffer & DiskSliceLease persistence
    const diskOffer = await prisma.diskOffer.create({
      data: {
        workerId: worker.id,
        title: '10 GB NVMe ext4 slice',
        diskGbAllocated: 10,
        pricePerHourCents: 25,
        status: OfferStatus.ACTIVE,
      },
    });
    const diskLease = await prisma.diskSliceLease.create({
      data: {
        consumerId: consumerUser.consumerProfile.id,
        offerId: diskOffer.id,
        workerId: worker.id,
        status: DiskSliceStatus.PROVISIONING,
        sizeGb: 10,
        quotaBytes: 10n * 1024n * 1024n * 1024n,
        consumerPublicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKeyOnlyForDbTest consumer@test',
        maxBudgetCents: 500n,
        heldAmountCents: 500n,
        hourlyRateCents: 25,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    assert.equal(diskLease.sizeGb, 10);
    assert.equal(diskLease.status, DiskSliceStatus.PROVISIONING);
  });
});
