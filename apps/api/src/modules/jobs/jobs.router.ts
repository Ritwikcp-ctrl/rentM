import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import {
  ArtifactKind,
  ArtifactStatus,
  AssignmentStatus,
  BillingStatus,
  JobStatus,
  LedgerAccountType,
  LedgerEntryDirection,
  OfferStatus,
  TransactionStatus,
  TransactionType,
  WorkerStatus,
  prisma,
} from '@compute/db';
import type { JobArtifactDto, JobDetailDto, JobDto } from '@compute/shared-types';
import { completeJobSchema, createJobSchema, uploadArtifactSchema } from '@compute/validation';
import type { AppConfig } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { readArtifactBytes, saveArtifactBytes } from '../../lib/storage.js';
import { parseWithSchema, requireParam } from '../../lib/validate.js';
import { requireAuth, requireDeviceAuth } from '../../middleware/auth.js';

const PLATFORM_FEE_BPS = 1000n; // 10%
const BPS_DENOMINATOR = 10_000n;

function toStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function validateEgressAllowlistForJobType(jobType: string, allowlist: string[]): void {
  for (const entry of allowlist) {
    if (entry === '*' || entry === '0.0.0.0/0' || entry === '::/0') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Wildcard egress allowlist entries are forbidden');
    }
  }
  if (
    (jobType === 'OFFLINE_BATCH' || jobType === 'DETERMINISTIC_COMPUTE') &&
    allowlist.length > 0
  ) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Job type ${jobType} requires strict deny-all egress (empty allowlist)`,
    );
  }
}

function toJobDto(job: {
  id: string;
  consumerId: string;
  offerId: string | null;
  status: JobStatus;
  jobType: string;
  imageRef: string;
  command: unknown;
  egressAllowlist: unknown;
  inputArtifactUris: unknown;
  outputArtifactUris: unknown;
  cpuCoresLimit: number;
  ramMbLimit: number;
  diskGbLimit: number;
  pidsLimit: number;
  ioMaxBps: number | null;
  gpuCountLimit: number;
  timeoutSec: number;
  deterministic: boolean;
  redundancyCount: number;
  verifiedOutputSha256: string | null;
  maxBudgetCents: bigint;
  exitCode: number | null;
  outputSummary: string | null;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}): JobDto {
  return {
    id: job.id,
    consumerId: job.consumerId,
    offerId: job.offerId,
    status: job.status,
    jobType: job.jobType,
    imageRef: job.imageRef,
    command: toStringArray(job.command),
    egressAllowlist: toStringArray(job.egressAllowlist),
    inputArtifactUris: toStringArray(job.inputArtifactUris),
    outputArtifactUris: toStringArray(job.outputArtifactUris),
    cpuCoresLimit: job.cpuCoresLimit,
    ramMbLimit: job.ramMbLimit,
    diskGbLimit: job.diskGbLimit,
    pidsLimit: job.pidsLimit,
    ioMaxBps: job.ioMaxBps,
    gpuCountLimit: job.gpuCountLimit,
    timeoutSec: job.timeoutSec,
    deterministic: job.deterministic,
    redundancyCount: job.redundancyCount,
    verifiedOutputSha256: job.verifiedOutputSha256,
    maxBudgetCents: job.maxBudgetCents.toString(),
    exitCode: job.exitCode,
    outputSummary: job.outputSummary,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}

function toArtifactDto(artifact: {
  id: string;
  jobId: string;
  kind: ArtifactKind;
  status: ArtifactStatus;
  fileName: string;
  contentType: string | null;
  sizeBytes: bigint | null;
  sha256: string | null;
  createdAt: Date;
}): JobArtifactDto {
  return {
    id: artifact.id,
    jobId: artifact.jobId,
    kind: artifact.kind,
    status: artifact.status,
    fileName: artifact.fileName,
    contentType: artifact.contentType,
    sizeBytes: artifact.sizeBytes?.toString() ?? null,
    sha256: artifact.sha256,
    createdAt: artifact.createdAt.toISOString(),
  };
}

function calculateGrossCents(
  billableSeconds: number,
  hourlyRateCents: number,
  heldAmountCents: bigint,
  succeeded: boolean,
): bigint {
  if (!succeeded || billableSeconds <= 0) {
    return 0n;
  }
  const numerator = BigInt(billableSeconds) * BigInt(hourlyRateCents);
  const prorated = (numerator + 3599n) / 3600n;
  return prorated > heldAmountCents ? heldAmountCents : prorated;
}

async function persistArtifact(params: {
  artifactsDir: string;
  jobId: string;
  kind: ArtifactKind;
  fileName: string;
  contentType: string;
  bytes: Buffer;
}): Promise<JobArtifactDto> {
  const objectKey = `jobs/${params.jobId}/${params.kind.toLowerCase()}/${randomUUID()}-${params.fileName}`;
  const { sizeBytes, sha256 } = await saveArtifactBytes(
    params.artifactsDir,
    objectKey,
    params.bytes,
  );
  const artifact = await prisma.jobArtifact.create({
    data: {
      jobId: params.jobId,
      kind: params.kind,
      status: ArtifactStatus.UPLOADED,
      objectKey,
      bucket: 'local-storage',
      fileName: params.fileName,
      contentType: params.contentType,
      sizeBytes,
      sha256,
    },
  });
  return toArtifactDto(artifact);
}

async function sendArtifactDownload(
  res: Response,
  artifactsDir: string,
  artifact: { objectKey: string; fileName: string; contentType: string | null },
): Promise<void> {
  const bytes = await readArtifactBytes(artifactsDir, artifact.objectKey);
  res.setHeader('content-type', artifact.contentType ?? 'application/octet-stream');
  res.setHeader('content-disposition', `attachment; filename="${artifact.fileName}"`);
  res.status(200).send(bytes);
}

export function createJobsRouter(config: AppConfig): Router {
  const router = Router();

  // Consumer submits a job against an active offer and holds maxBudgetCents in escrow.
  router.post(
    '/',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }

      const input = parseWithSchema(createJobSchema, req.body);
      validateEgressAllowlistForJobType(input.jobType, input.egressAllowlist);
      const maxBudgetCents = BigInt(input.maxBudgetCents);
      const redundancyCount = input.deterministic ? 2 : 1;

      const job = await prisma.$transaction(async (db) => {
        const consumer = await db.consumerProfile.findUnique({
          where: { userId: authUser.userId },
        });
        if (!consumer) {
          throw new AppError(403, 'FORBIDDEN', 'Consumer profile required to submit jobs');
        }

        const existingTx = await db.transaction.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existingTx?.jobId) {
          const existingJob = await db.job.findUnique({ where: { id: existingTx.jobId } });
          if (existingJob) {
            return existingJob;
          }
        }

        const offer = input.offerId
          ? await db.resourceOffer.findUnique({
              where: { id: input.offerId },
              include: { worker: true },
            })
          : await db.resourceOffer.findFirst({
              where: {
                status: OfferStatus.ACTIVE,
                worker: { status: WorkerStatus.ONLINE },
                cpuCoresAllocated: { gte: input.cpuCoresLimit },
                ramMbAllocated: { gte: input.ramMbLimit },
                diskGbAllocated: { gte: input.diskGbLimit },
              },
              include: { worker: true },
              orderBy: { pricePerHourCents: 'asc' },
            });

        if (!offer || offer.status !== OfferStatus.ACTIVE) {
          throw new AppError(404, 'NOT_FOUND', 'Active matching resource offer not found');
        }
        if (offer.worker.status !== WorkerStatus.ONLINE) {
          throw new AppError(409, 'INVALID_STATE', 'Target worker is not currently online');
        }
        if (
          input.cpuCoresLimit > offer.cpuCoresAllocated ||
          input.ramMbLimit > offer.ramMbAllocated ||
          input.diskGbLimit > offer.diskGbAllocated ||
          input.gpuCountLimit > offer.gpuCountAllocated
        ) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Job limits exceed resource offer capacity');
        }

        const debited = await db.wallet.updateMany({
          where: {
            userId: authUser.userId,
            availableCents: { gte: maxBudgetCents },
          },
          data: {
            availableCents: { decrement: maxBudgetCents },
            heldCents: { increment: maxBudgetCents },
          },
        });
        if (debited.count === 0) {
          throw new AppError(402, 'INSUFFICIENT_FUNDS', 'Insufficient wallet balance for max budget');
        }

        const wallet = await db.wallet.findUniqueOrThrow({
          where: { userId: authUser.userId },
        });

        const now = new Date();
        const createdJob = await db.job.create({
          data: {
            consumerId: consumer.id,
            offerId: input.offerId ?? null,
            status: JobStatus.QUEUED,
            jobType: input.jobType,
            imageRef: input.imageRef,
            command: input.command,
            ...(input.envVars !== undefined ? { envVars: input.envVars } : {}),
            egressAllowlist: input.egressAllowlist,
            inputArtifactUris: input.inputArtifactUris,
            outputArtifactUris: input.outputArtifactUris,
            cpuCoresLimit: input.cpuCoresLimit,
            ramMbLimit: input.ramMbLimit,
            diskGbLimit: input.diskGbLimit,
            pidsLimit: input.pidsLimit,
            ...(input.ioMaxBps !== undefined ? { ioMaxBps: input.ioMaxBps } : {}),
            gpuCountLimit: input.gpuCountLimit,
            timeoutSec: input.timeoutSec,
            deterministic: input.deterministic,
            redundancyCount,
            maxBudgetCents,
            queuedAt: now,
            billingRecord: {
              create: {
                heldAmountCents: maxBudgetCents,
                hourlyRateCents: offer.pricePerHourCents,
                status: BillingStatus.HELD,
              },
            },
          },
        });

        const entryGroupId = randomUUID();
        await db.transaction.create({
          data: {
            walletId: wallet.id,
            jobId: createdJob.id,
            type: TransactionType.ESCROW_HOLD,
            status: TransactionStatus.COMPLETED,
            amountCents: maxBudgetCents,
            balanceAfterCents: wallet.availableCents,
            idempotencyKey: input.idempotencyKey,
            description: `Escrow hold for job ${createdJob.id}`,
            ledgerEntries: {
              createMany: {
                data: [
                  {
                    walletId: wallet.id,
                    accountType: LedgerAccountType.CONSUMER_AVAILABLE,
                    direction: LedgerEntryDirection.DEBIT,
                    amountCents: maxBudgetCents,
                    entryGroupId,
                  },
                  {
                    walletId: wallet.id,
                    accountType: LedgerAccountType.CONSUMER_ESCROW,
                    direction: LedgerEntryDirection.CREDIT,
                    amountCents: maxBudgetCents,
                    entryGroupId,
                  },
                ],
              },
            },
          },
        });

        await db.consumerProfile.update({
          where: { id: consumer.id },
          data: { totalJobsSubmitted: { increment: 1 } },
        });

        return createdJob;
      });

      res.status(201).json({ data: toJobDto(job) });
    }),
  );

  // Consumer lists their submitted jobs.
  router.get(
    '/',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }

      const consumer = await prisma.consumerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!consumer) {
        throw new AppError(403, 'FORBIDDEN', 'Consumer profile required');
      }

      const jobs = await prisma.job.findMany({
        where: { consumerId: consumer.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      res.status(200).json({ data: jobs.map(toJobDto) });
    }),
  );

  // Consumer cancels a queued job and receives a full escrow refund.
  router.post(
    '/:id/cancel',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const jobId = requireParam(req, 'id');

      const cancelledJob = await prisma.$transaction(async (db) => {
        const consumer = await db.consumerProfile.findUnique({
          where: { userId: authUser.userId },
        });
        if (!consumer) {
          throw new AppError(403, 'FORBIDDEN', 'Consumer profile required');
        }

        const job = await db.job.findUnique({
          where: { id: jobId },
          include: { billingRecord: true },
        });
        if (!job || job.consumerId !== consumer.id) {
          throw new AppError(404, 'NOT_FOUND', 'Job not found');
        }
        if (job.status !== JobStatus.QUEUED && job.status !== JobStatus.PENDING) {
          throw new AppError(409, 'INVALID_STATE', 'Only queued jobs can be cancelled');
        }

        const billing = job.billingRecord;
        if (!billing || billing.status !== BillingStatus.HELD) {
          throw new AppError(409, 'INVALID_STATE', 'Job escrow is not in HELD state');
        }

        const updatedWallet = await db.wallet.update({
          where: { userId: authUser.userId },
          data: {
            heldCents: { decrement: billing.heldAmountCents },
            availableCents: { increment: billing.heldAmountCents },
          },
        });

        const entryGroupId = randomUUID();
        await db.transaction.create({
          data: {
            walletId: updatedWallet.id,
            jobId,
            type: TransactionType.ESCROW_RELEASE,
            status: TransactionStatus.COMPLETED,
            amountCents: billing.heldAmountCents,
            balanceAfterCents: updatedWallet.availableCents,
            idempotencyKey: `cancel-${jobId}`,
            description: `Full escrow refund for cancelled job ${jobId}`,
            ledgerEntries: {
              createMany: {
                data: [
                  {
                    walletId: updatedWallet.id,
                    accountType: LedgerAccountType.CONSUMER_ESCROW,
                    direction: LedgerEntryDirection.DEBIT,
                    amountCents: billing.heldAmountCents,
                    entryGroupId,
                  },
                  {
                    walletId: updatedWallet.id,
                    accountType: LedgerAccountType.CONSUMER_AVAILABLE,
                    direction: LedgerEntryDirection.CREDIT,
                    amountCents: billing.heldAmountCents,
                    entryGroupId,
                  },
                ],
              },
            },
          },
        });

        const now = new Date();
        await db.jobBillingRecord.update({
          where: { id: billing.id },
          data: {
            status: BillingStatus.REFUNDED,
            settledAt: now,
          },
        });

        return db.job.update({
          where: { id: jobId },
          data: {
            status: JobStatus.CANCELLED,
            finishedAt: now,
          },
        });
      });

      res.status(200).json({ data: toJobDto(cancelledJob) });
    }),
  );

  // Authenticated worker claims the next eligible job (supports single-offer, auto-matched, and 2-provider deterministic jobs).
  router.post(
    '/claim',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }

      const claimed = await prisma.$transaction(async (db) => {
        const workerOffers = await db.resourceOffer.findMany({
          where: { workerId: device.workerId, status: OfferStatus.ACTIVE },
        });
        const maxCpu = workerOffers.reduce((m, o) => Math.max(m, o.cpuCoresAllocated), 0);
        const maxRam = workerOffers.reduce((m, o) => Math.max(m, o.ramMbAllocated), 0);
        const maxDisk = workerOffers.reduce((m, o) => Math.max(m, o.diskGbAllocated), 0);

        const candidates = await db.job.findMany({
          where: {
            status: { in: [JobStatus.QUEUED, JobStatus.ASSIGNED, JobStatus.RUNNING] },
            cpuCoresLimit: { lte: maxCpu },
            ramMbLimit: { lte: maxRam },
            diskGbLimit: { lte: maxDisk },
          },
          orderBy: { queuedAt: 'asc' },
          take: 25,
          include: {
            offer: { select: { workerId: true } },
            assignments: {
              orderBy: { fencingToken: 'desc' },
            },
          },
        });

        const nextJob = candidates.find((candidate) => {
          const activeOrDone = candidate.assignments.filter(
            (a) =>
              a.status === AssignmentStatus.OFFERED ||
              a.status === AssignmentStatus.LEASED ||
              a.status === AssignmentStatus.RUNNING ||
              a.status === AssignmentStatus.COMPLETED,
          );
          if (activeOrDone.length >= candidate.redundancyCount) {
            return false;
          }
          if (activeOrDone.some((a) => a.workerId === device.workerId)) {
            return false;
          }
          if (
            candidate.redundancyCount === 1 &&
            candidate.offerId !== null &&
            candidate.offer?.workerId !== device.workerId
          ) {
            return false;
          }
          return true;
        });

        if (!nextJob) {
          return null;
        }

        const nextToken = (nextJob.assignments[0]?.fencingToken ?? 0) + 1;
        const now = new Date();
        const leaseExpiresAt = new Date(now.getTime() + (nextJob.timeoutSec + 60) * 1000);

        if (nextJob.status === JobStatus.QUEUED) {
          await db.job.update({
            where: { id: nextJob.id },
            data: { status: JobStatus.ASSIGNED, startedAt: now },
          });
        }

        const assignment = await db.jobAssignment.create({
          data: {
            jobId: nextJob.id,
            workerId: device.workerId,
            fencingToken: nextToken,
            status: AssignmentStatus.LEASED,
            leaseExpiresAt,
            claimedAt: now,
          },
        });

        await db.worker.update({
          where: { id: device.workerId },
          data: { status: WorkerStatus.BUSY, missedHeartbeats: 0, lastHeartbeatAt: now },
        });

        const refreshedJob = await db.job.findUniqueOrThrow({ where: { id: nextJob.id } });
        return { job: refreshedJob, assignment };
      });

      if (!claimed) {
        res.status(200).json({ data: null });
        return;
      }

      res.status(200).json({
        data: {
          job: toJobDto(claimed.job),
          assignment: {
            id: claimed.assignment.id,
            fencingToken: claimed.assignment.fencingToken,
            leaseExpiresAt: claimed.assignment.leaseExpiresAt.toISOString(),
          },
        },
      });
    }),
  );

  // Worker completes a leased job with fencing token verification and double-entry settlement.
  router.post(
    '/:id/complete',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }
      const jobId = requireParam(req, 'id');
      const input = parseWithSchema(completeJobSchema, req.body);

      const completed = await prisma.$transaction(async (db) => {
        const assignment = await db.jobAssignment.findUnique({
          where: { id: input.assignmentId },
          include: {
            job: {
              include: {
                consumer: true,
                billingRecord: true,
              },
            },
            worker: {
              include: {
                provider: true,
              },
            },
          },
        });

        if (
          !assignment ||
          assignment.jobId !== jobId ||
          assignment.workerId !== device.workerId
        ) {
          throw new AppError(404, 'NOT_FOUND', 'Job assignment not found for worker');
        }
        if (assignment.fencingToken !== input.fencingToken) {
          throw new AppError(409, 'CONFLICT', 'Stale fencing token rejected');
        }
        if (
          assignment.status !== AssignmentStatus.OFFERED &&
          assignment.status !== AssignmentStatus.LEASED &&
          assignment.status !== AssignmentStatus.RUNNING
        ) {
          throw new AppError(409, 'INVALID_STATE', 'Assignment already finalized');
        }

        const billing = assignment.job.billingRecord;
        if (!billing || billing.status !== BillingStatus.HELD) {
          throw new AppError(409, 'INVALID_STATE', 'Job billing record is not in HELD state');
        }

        const now = new Date();
        await db.jobAssignment.update({
          where: { id: assignment.id },
          data: {
            status: input.succeeded ? AssignmentStatus.COMPLETED : AssignmentStatus.FAILED,
            completedAt: now,
            exitCode: input.exitCode,
            billableSeconds: input.billableSeconds,
            ...(input.outputSha256 !== undefined ? { outputSha256: input.outputSha256 } : {}),
            ...(input.outputSummary !== undefined ? { outputSummary: input.outputSummary } : {}),
            ...(input.runtimeUsed !== undefined ? { runtimeUsed: input.runtimeUsed } : {}),
            ...(input.errorMessage !== undefined ? { failureReason: input.errorMessage } : {}),
          },
        });

        await db.worker.update({
          where: { id: device.workerId },
          data: { status: WorkerStatus.ONLINE, missedHeartbeats: 0, lastHeartbeatAt: now },
        });

        const redundancyCount = assignment.job.redundancyCount;
        let finalSucceeded = input.succeeded;
        let finalErrorMessage = input.errorMessage;
        let verifiedOutputSha256: string | undefined;
        let payoutAssignments: Array<{
          providerUserId: string;
          providerId: string;
          billableSeconds: number;
        }> = [
          {
            providerUserId: assignment.worker.provider.userId,
            providerId: assignment.worker.providerId,
            billableSeconds: input.billableSeconds,
          },
        ];

        if (redundancyCount > 1 && input.succeeded) {
          const completedPeers = await db.jobAssignment.findMany({
            where: { jobId, status: AssignmentStatus.COMPLETED },
            include: { worker: { include: { provider: true } } },
            orderBy: { fencingToken: 'asc' },
          });

          if (completedPeers.length < redundancyCount) {
            const pendingJob = await db.job.update({
              where: { id: jobId },
              data: { status: JobStatus.RUNNING },
            });
            return {
              updatedJob: pendingJob,
              settled: false as const,
              grossCents: 0n,
              platformFeeCents: 0n,
              providerNetCents: 0n,
              refundCents: 0n,
            };
          }

          const first = completedPeers[0];
          const second = completedPeers[1];
          if (
            !first?.outputSha256 ||
            !second?.outputSha256 ||
            first.outputSha256 !== second.outputSha256
          ) {
            finalSucceeded = false;
            finalErrorMessage =
              'Redundant execution output hash mismatch between providers';
          } else {
            verifiedOutputSha256 = first.outputSha256;
            payoutAssignments = [
              {
                providerUserId: first.worker.provider.userId,
                providerId: first.worker.providerId,
                billableSeconds: first.billableSeconds,
              },
              {
                providerUserId: second.worker.provider.userId,
                providerId: second.worker.providerId,
                billableSeconds: second.billableSeconds,
              },
            ];
          }
        }

        const totalBillableSeconds = payoutAssignments.reduce(
          (sum, a) => Math.max(sum, a.billableSeconds),
          0,
        );
        const grossCents = calculateGrossCents(
          totalBillableSeconds,
          billing.hourlyRateCents,
          billing.heldAmountCents,
          finalSucceeded,
        );
        const platformFeeCents = (grossCents * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
        const providerNetCents = grossCents - platformFeeCents;
        const refundCents = billing.heldAmountCents - grossCents;

        const consumerWallet = await db.wallet.update({
          where: { userId: assignment.job.consumer.userId },
          data: {
            heldCents: { decrement: billing.heldAmountCents },
            availableCents: { increment: refundCents },
          },
        });

        const entryGroupId = randomUUID();
        const ledgerRows: Array<{
          walletId: string | null;
          accountType: LedgerAccountType;
          direction: LedgerEntryDirection;
          amountCents: bigint;
          entryGroupId: string;
        }> = [
          {
            walletId: consumerWallet.id,
            accountType: LedgerAccountType.CONSUMER_ESCROW,
            direction: LedgerEntryDirection.DEBIT,
            amountCents: billing.heldAmountCents,
            entryGroupId,
          },
        ];

        if (refundCents > 0n) {
          ledgerRows.push({
            walletId: consumerWallet.id,
            accountType: LedgerAccountType.CONSUMER_AVAILABLE,
            direction: LedgerEntryDirection.CREDIT,
            amountCents: refundCents,
            entryGroupId,
          });
        }

        if (providerNetCents > 0n) {
          const shareCount = BigInt(payoutAssignments.length);
          const perProvider = providerNetCents / shareCount;
          const remainder = providerNetCents % shareCount;

          for (let i = 0; i < payoutAssignments.length; i += 1) {
            const target = payoutAssignments[i]!;
            const creditAmount = perProvider + (i === 0 ? remainder : 0n);
            if (creditAmount <= 0n) {
              continue;
            }
            const providerWallet = await db.wallet.update({
              where: { userId: target.providerUserId },
              data: { availableCents: { increment: creditAmount } },
            });
            ledgerRows.push({
              walletId: providerWallet.id,
              accountType: LedgerAccountType.PROVIDER_PAYABLE,
              direction: LedgerEntryDirection.CREDIT,
              amountCents: creditAmount,
              entryGroupId,
            });
          }
        }

        if (platformFeeCents > 0n) {
          ledgerRows.push({
            walletId: null,
            accountType: LedgerAccountType.PLATFORM_REVENUE,
            direction: LedgerEntryDirection.CREDIT,
            amountCents: platformFeeCents,
            entryGroupId,
          });
        }

        await db.transaction.create({
          data: {
            walletId: consumerWallet.id,
            jobId,
            type: finalSucceeded ? TransactionType.JOB_PAYMENT : TransactionType.REFUND,
            status: TransactionStatus.COMPLETED,
            amountCents: grossCents > 0n ? grossCents : billing.heldAmountCents,
            balanceAfterCents: consumerWallet.availableCents,
            idempotencyKey: `settle-${jobId}-${assignment.id}`,
            description: `Settlement for job ${jobId}`,
            ledgerEntries: {
              createMany: {
                data: ledgerRows,
              },
            },
          },
        });

        await db.jobBillingRecord.update({
          where: { id: billing.id },
          data: {
            billableSeconds: totalBillableSeconds,
            grossAmountCents: grossCents,
            platformFeeCents,
            providerNetCents,
            status: finalSucceeded ? BillingStatus.SETTLED : BillingStatus.REFUNDED,
            settledAt: now,
          },
        });

        const updatedJob = await db.job.update({
          where: { id: jobId },
          data: {
            status: finalSucceeded ? JobStatus.COMPLETED : JobStatus.FAILED,
            exitCode: finalSucceeded ? input.exitCode : input.exitCode || 1,
            finishedAt: now,
            ...(verifiedOutputSha256 !== undefined ? { verifiedOutputSha256 } : {}),
            ...(input.outputSummary !== undefined ? { outputSummary: input.outputSummary } : {}),
            ...(finalErrorMessage !== undefined ? { errorMessage: finalErrorMessage } : {}),
          },
        });

        if (finalSucceeded) {
          for (const target of payoutAssignments) {
            await db.providerProfile.update({
              where: { id: target.providerId },
              data: { totalJobsCompleted: { increment: 1 } },
            });
          }
        }

        return {
          updatedJob,
          settled: true as const,
          grossCents,
          platformFeeCents,
          providerNetCents,
          refundCents,
        };
      });

      const logContent = input.outputSummary ?? completed.updatedJob.errorMessage ?? input.errorMessage;
      if (logContent && logContent.length > 0) {
        await persistArtifact({
          artifactsDir: config.artifactsDir,
          jobId,
          kind: ArtifactKind.LOG,
          fileName: 'output.log',
          contentType: 'text/plain; charset=utf-8',
          bytes: Buffer.from(`${logContent}\n`, 'utf8'),
        });
      }

      res.status(200).json({
        data: {
          job: toJobDto(completed.updatedJob),
          settlement: completed.settled
            ? {
                grossAmountCents: completed.grossCents.toString(),
                platformFeeCents: completed.platformFeeCents.toString(),
                providerNetCents: completed.providerNetCents.toString(),
                refundCents: completed.refundCents.toString(),
              }
            : null,
        },
      });
    }),
  );

  // Consumer uploads an INPUT artifact for one of their jobs.
  router.post(
    '/:id/artifacts',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const jobId = requireParam(req, 'id');
      const input = parseWithSchema(uploadArtifactSchema, req.body);

      const consumer = await prisma.consumerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!consumer) {
        throw new AppError(403, 'FORBIDDEN', 'Consumer profile required');
      }
      const job = await prisma.job.findUnique({ where: { id: jobId } });
      if (!job || job.consumerId !== consumer.id) {
        throw new AppError(404, 'NOT_FOUND', 'Job not found');
      }

      const bytes = Buffer.from(input.contentBase64, 'base64');
      const artifact = await persistArtifact({
        artifactsDir: config.artifactsDir,
        jobId,
        kind: ArtifactKind.INPUT,
        fileName: input.fileName,
        contentType: input.contentType,
        bytes,
      });
      res.status(201).json({ data: artifact });
    }),
  );

  // Consumer downloads an artifact belonging to one of their jobs.
  router.get(
    '/:id/artifacts/:artifactId/download',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const jobId = requireParam(req, 'id');
      const artifactId = requireParam(req, 'artifactId');

      const consumer = await prisma.consumerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!consumer) {
        throw new AppError(403, 'FORBIDDEN', 'Consumer profile required');
      }

      const artifact = await prisma.jobArtifact.findUnique({
        where: { id: artifactId },
        include: { job: { select: { consumerId: true } } },
      });
      if (!artifact || artifact.jobId !== jobId || artifact.job.consumerId !== consumer.id) {
        throw new AppError(404, 'NOT_FOUND', 'Artifact not found');
      }

      await sendArtifactDownload(res, config.artifactsDir, artifact);
    }),
  );

  // Assigned worker lists INPUT artifacts for a job it holds.
  router.get(
    '/:id/worker-artifacts',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }
      const jobId = requireParam(req, 'id');

      const assignment = await prisma.jobAssignment.findFirst({
        where: { jobId, workerId: device.workerId },
      });
      if (!assignment) {
        throw new AppError(404, 'NOT_FOUND', 'Worker assignment not found');
      }

      const artifacts = await prisma.jobArtifact.findMany({
        where: { jobId, kind: ArtifactKind.INPUT },
        orderBy: { createdAt: 'asc' },
      });
      res.status(200).json({ data: artifacts.map(toArtifactDto) });
    }),
  );

  // Assigned worker downloads an INPUT artifact into its job workspace.
  router.get(
    '/:id/worker-artifacts/:artifactId/download',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }
      const jobId = requireParam(req, 'id');
      const artifactId = requireParam(req, 'artifactId');

      const assignment = await prisma.jobAssignment.findFirst({
        where: { jobId, workerId: device.workerId },
      });
      if (!assignment) {
        throw new AppError(404, 'NOT_FOUND', 'Worker assignment not found');
      }

      const artifact = await prisma.jobArtifact.findUnique({ where: { id: artifactId } });
      if (!artifact || artifact.jobId !== jobId) {
        throw new AppError(404, 'NOT_FOUND', 'Artifact not found');
      }

      await sendArtifactDownload(res, config.artifactsDir, artifact);
    }),
  );

  // Assigned worker uploads an OUTPUT artifact produced during execution.
  router.post(
    '/:id/worker-artifacts',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }
      const jobId = requireParam(req, 'id');
      const input = parseWithSchema(uploadArtifactSchema, req.body);

      const assignment = await prisma.jobAssignment.findFirst({
        where: { jobId, workerId: device.workerId },
      });
      if (!assignment) {
        throw new AppError(404, 'NOT_FOUND', 'Worker assignment not found');
      }

      const bytes = Buffer.from(input.contentBase64, 'base64');
      const artifact = await persistArtifact({
        artifactsDir: config.artifactsDir,
        jobId,
        kind: ArtifactKind.OUTPUT,
        fileName: input.fileName,
        contentType: input.contentType,
        bytes,
      });
      res.status(201).json({ data: artifact });
    }),
  );

  // Consumer fetches details, assignments, billing, and artifacts for one of their jobs.
  router.get(
    '/:id',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const jobId = requireParam(req, 'id');

      const consumer = await prisma.consumerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!consumer) {
        throw new AppError(403, 'FORBIDDEN', 'Consumer profile required');
      }

      const job = await prisma.job.findUnique({
        where: { id: jobId },
        include: {
          assignments: { orderBy: { fencingToken: 'desc' } },
          billingRecord: true,
          artifacts: { orderBy: { createdAt: 'asc' } },
        },
      });
      if (!job || job.consumerId !== consumer.id) {
        throw new AppError(404, 'NOT_FOUND', 'Job not found');
      }

      const detail: JobDetailDto = {
        ...toJobDto(job),
        assignments: job.assignments.map((a) => ({
          id: a.id,
          workerId: a.workerId,
          fencingToken: a.fencingToken,
          status: a.status,
          leaseExpiresAt: a.leaseExpiresAt.toISOString(),
          outputSha256: a.outputSha256,
          runtimeUsed: a.runtimeUsed,
        })),
        billing: job.billingRecord
          ? {
              heldAmountCents: job.billingRecord.heldAmountCents.toString(),
              grossAmountCents: job.billingRecord.grossAmountCents.toString(),
              platformFeeCents: job.billingRecord.platformFeeCents.toString(),
              providerNetCents: job.billingRecord.providerNetCents.toString(),
              status: job.billingRecord.status,
            }
          : null,
        artifacts: job.artifacts.map(toArtifactDto),
      };

      res.status(200).json({ data: detail });
    }),
  );

  return router;
}
