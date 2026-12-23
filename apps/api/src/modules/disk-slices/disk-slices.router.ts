import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import {
  BillingStatus,
  DiskSliceStatus,
  LedgerAccountType,
  LedgerEntryDirection,
  OfferStatus,
  TransactionStatus,
  TransactionType,
  WorkerStatus,
  prisma,
} from '@compute/db';
import type {
  DiskOfferDto,
  DiskSliceLeaseDto,
  DiskSliceStatusName,
  PendingDiskSliceCommandDto,
} from '@compute/shared-types';
import {
  createDiskLeaseSchema,
  createDiskOfferSchema,
  listDiskOffersQuerySchema,
  reportDiskProvisionedSchema,
  reportDiskReleasedSchema,
  reportDiskUsageSchema,
  updateDiskOfferSchema,
} from '@compute/validation';
import type { AppConfig } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseWithSchema, requireParam } from '../../lib/validate.js';
import { requireAuth, requireDeviceAuth } from '../../middleware/auth.js';

const PLATFORM_FEE_BPS = 1000n; // 10%
const BPS_DENOMINATOR = 10_000n;
const BYTES_PER_GB = 1024n * 1024n * 1024n;

function toDiskOfferDto(offer: {
  id: string;
  workerId: string;
  title: string;
  description: string | null;
  diskGbAllocated: number;
  pricePerHourCents: number;
  currency: string;
  minDurationSec: number;
  maxDurationSec: number;
  status: OfferStatus;
}): DiskOfferDto {
  return {
    id: offer.id,
    workerId: offer.workerId,
    title: offer.title,
    description: offer.description,
    diskGbAllocated: offer.diskGbAllocated,
    pricePerHourCents: offer.pricePerHourCents,
    currency: offer.currency,
    minDurationSec: offer.minDurationSec,
    maxDurationSec: offer.maxDurationSec,
    status: offer.status,
  };
}

function toDiskLeaseDto(lease: {
  id: string;
  consumerId: string;
  offerId: string;
  workerId: string;
  status: DiskSliceStatus;
  sizeGb: number;
  quotaBytes: bigint;
  usedBytes: bigint;
  sftpHost: string | null;
  sftpPort: number | null;
  sftpUsername: string | null;
  sftpRemotePath: string | null;
  maxBudgetCents: bigint;
  heldAmountCents: bigint;
  grossAmountCents: bigint;
  platformFeeCents: bigint;
  providerNetCents: bigint;
  billingStatus: BillingStatus;
  errorMessage: string | null;
  provisionedAt: Date | null;
  terminatedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}): DiskSliceLeaseDto {
  return {
    id: lease.id,
    consumerId: lease.consumerId,
    offerId: lease.offerId,
    workerId: lease.workerId,
    status: lease.status as DiskSliceStatusName,
    sizeGb: lease.sizeGb,
    quotaBytes: lease.quotaBytes.toString(),
    usedBytes: lease.usedBytes.toString(),
    sftpHost: lease.sftpHost,
    sftpPort: lease.sftpPort,
    sftpUsername: lease.sftpUsername,
    sftpRemotePath: lease.sftpRemotePath,
    maxBudgetCents: lease.maxBudgetCents.toString(),
    heldAmountCents: lease.heldAmountCents.toString(),
    grossAmountCents: lease.grossAmountCents.toString(),
    platformFeeCents: lease.platformFeeCents.toString(),
    providerNetCents: lease.providerNetCents.toString(),
    billingStatus: lease.billingStatus,
    errorMessage: lease.errorMessage,
    provisionedAt: lease.provisionedAt?.toISOString() ?? null,
    terminatedAt: lease.terminatedAt?.toISOString() ?? null,
    expiresAt: lease.expiresAt.toISOString(),
    createdAt: lease.createdAt.toISOString(),
  };
}

function calculateLeaseGrossCents(
  elapsedSeconds: number,
  hourlyRateCents: number,
  heldAmountCents: bigint,
  charge: boolean,
): bigint {
  if (!charge || elapsedSeconds <= 0) {
    return 0n;
  }
  const numerator = BigInt(elapsedSeconds) * BigInt(hourlyRateCents);
  const prorated = (numerator + 3599n) / 3600n;
  return prorated > heldAmountCents ? heldAmountCents : prorated;
}

/**
 * Settle a disk-slice lease in double-entry ledger, releasing escrow and crediting
 * provider + platform revenue (or issuing a full refund when charge=false).
 */
export async function settleDiskLeaseInDb(params: {
  leaseId: string;
  targetStatus: DiskSliceStatus;
  charge: boolean;
  errorMessage?: string;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  return prisma.$transaction(async (db) => {
    const lease = await db.diskSliceLease.findUnique({
      where: { id: params.leaseId },
      include: {
        consumer: true,
        worker: { include: { provider: true } },
      },
    });
    if (!lease) {
      throw new AppError(404, 'NOT_FOUND', 'Disk slice lease not found');
    }
    if (lease.billingStatus !== BillingStatus.HELD) {
      throw new AppError(409, 'INVALID_STATE', 'Disk slice escrow is already settled');
    }

    const startTime = lease.provisionedAt ?? lease.createdAt;
    const endTime = lease.terminatedAt ?? now;
    const elapsedSeconds = params.charge
      ? Math.max(1, Math.ceil((endTime.getTime() - startTime.getTime()) / 1000))
      : 0;

    const grossCents = calculateLeaseGrossCents(
      elapsedSeconds,
      lease.hourlyRateCents,
      lease.heldAmountCents,
      params.charge,
    );
    const platformFeeCents = (grossCents * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
    const providerNetCents = grossCents - platformFeeCents;
    const refundCents = lease.heldAmountCents - grossCents;

    const consumerWallet = await db.wallet.update({
      where: { userId: lease.consumer.userId },
      data: {
        heldCents: { decrement: lease.heldAmountCents },
        availableCents: { increment: refundCents },
      },
    });

    const providerWallet = await db.wallet.update({
      where: { userId: lease.worker.provider.userId },
      data: {
        availableCents: { increment: providerNetCents },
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
        amountCents: lease.heldAmountCents,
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
      ledgerRows.push({
        walletId: providerWallet.id,
        accountType: LedgerAccountType.PROVIDER_PAYABLE,
        direction: LedgerEntryDirection.CREDIT,
        amountCents: providerNetCents,
        entryGroupId,
      });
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
        diskLeaseId: lease.id,
        type: grossCents > 0n ? TransactionType.DISK_LEASE_PAYMENT : TransactionType.REFUND,
        status: TransactionStatus.COMPLETED,
        amountCents: grossCents > 0n ? grossCents : lease.heldAmountCents,
        balanceAfterCents: consumerWallet.availableCents,
        idempotencyKey: `settle-disk-${lease.id}`,
        description: `Settlement for disk slice lease ${lease.id}`,
        ledgerEntries: {
          createMany: {
            data: ledgerRows,
          },
        },
      },
    });

    return db.diskSliceLease.update({
      where: { id: lease.id },
      data: {
        status: params.targetStatus,
        grossAmountCents: grossCents,
        platformFeeCents,
        providerNetCents,
        billingStatus: params.charge ? BillingStatus.SETTLED : BillingStatus.REFUNDED,
        terminatedAt: lease.terminatedAt ?? now,
        ...(params.errorMessage !== undefined ? { errorMessage: params.errorMessage } : {}),
      },
    });
  });
}

export function createDiskSlicesRouter(config: AppConfig): Router {
  const router = Router();

  // Public marketplace search across active disk-slice offers on online workers.
  router.get(
    '/offers',
    asyncHandler(async (req, res) => {
      const query = parseWithSchema(listDiskOffersQuerySchema, req.query);
      const offers = await prisma.diskOffer.findMany({
        where: {
          status: OfferStatus.ACTIVE,
          worker: { status: WorkerStatus.ONLINE },
          ...(query.minDiskGb !== undefined ? { diskGbAllocated: { gte: query.minDiskGb } } : {}),
          ...(query.maxPricePerHourCents !== undefined
            ? { pricePerHourCents: { lte: query.maxPricePerHourCents } }
            : {}),
        },
        orderBy: { pricePerHourCents: 'asc' },
      });
      res.status(200).json({ data: offers.map(toDiskOfferDto) });
    }),
  );

  // Provider lists all disk-slice offers on their workers.
  router.get(
    '/offers/mine',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const provider = await prisma.providerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!provider) {
        throw new AppError(403, 'FORBIDDEN', 'Provider profile required');
      }

      const offers = await prisma.diskOffer.findMany({
        where: { worker: { providerId: provider.id } },
        orderBy: { createdAt: 'desc' },
      });
      res.status(200).json({ data: offers.map(toDiskOfferDto) });
    }),
  );

  // Provider publishes a disk-slice offer backed by one of their workers.
  router.post(
    '/offers',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const provider = await prisma.providerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!provider) {
        throw new AppError(403, 'FORBIDDEN', 'Provider profile required to create disk offers');
      }

      const input = parseWithSchema(createDiskOfferSchema, req.body);
      if (input.minDurationSec > input.maxDurationSec) {
        throw new AppError(400, 'VALIDATION_ERROR', 'minDurationSec cannot exceed maxDurationSec');
      }

      const worker = await prisma.worker.findUnique({
        where: { id: input.workerId },
        include: { hardwareSpec: true },
      });
      if (!worker || worker.providerId !== provider.id) {
        throw new AppError(404, 'NOT_FOUND', 'Worker not found for this provider');
      }
      if (worker.hardwareSpec && input.diskGbAllocated > worker.hardwareSpec.diskAvailableGb) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Disk offer allocation exceeds worker available disk capacity',
        );
      }

      const offer = await prisma.diskOffer.create({
        data: {
          workerId: worker.id,
          title: input.title,
          description: input.description ?? null,
          diskGbAllocated: input.diskGbAllocated,
          pricePerHourCents: input.pricePerHourCents,
          minDurationSec: input.minDurationSec,
          maxDurationSec: input.maxDurationSec,
        },
      });
      res.status(201).json({ data: toDiskOfferDto(offer) });
    }),
  );

  // Provider updates pricing or pauses/archives a disk-slice offer.
  router.patch(
    '/offers/:id',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const provider = await prisma.providerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!provider) {
        throw new AppError(403, 'FORBIDDEN', 'Provider profile required');
      }

      const offerId = requireParam(req, 'id');
      const existing = await prisma.diskOffer.findUnique({
        where: { id: offerId },
        include: { worker: { select: { providerId: true } } },
      });
      if (!existing || existing.worker.providerId !== provider.id) {
        throw new AppError(404, 'NOT_FOUND', 'Disk offer not found');
      }

      const input = parseWithSchema(updateDiskOfferSchema, req.body);
      const statusMap: Record<'ACTIVE' | 'PAUSED' | 'ARCHIVED', OfferStatus> = {
        ACTIVE: OfferStatus.ACTIVE,
        PAUSED: OfferStatus.PAUSED,
        ARCHIVED: OfferStatus.ARCHIVED,
      };

      const updated = await prisma.diskOffer.update({
        where: { id: existing.id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.pricePerHourCents !== undefined
            ? { pricePerHourCents: input.pricePerHourCents }
            : {}),
          ...(input.status !== undefined ? { status: statusMap[input.status] } : {}),
        },
      });
      res.status(200).json({ data: toDiskOfferDto(updated) });
    }),
  );

  // Consumer rents a disk slice against an active offer and holds maxBudgetCents in escrow.
  router.post(
    '/leases',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const input = parseWithSchema(createDiskLeaseSchema, req.body);
      const maxBudgetCents = BigInt(input.maxBudgetCents);

      const lease = await prisma.$transaction(async (db) => {
        const consumer = await db.consumerProfile.findUnique({
          where: { userId: authUser.userId },
        });
        if (!consumer) {
          throw new AppError(403, 'FORBIDDEN', 'Consumer profile required to rent disk slices');
        }

        const existingTx = await db.transaction.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existingTx?.diskLeaseId) {
          const existingLease = await db.diskSliceLease.findUnique({
            where: { id: existingTx.diskLeaseId },
          });
          if (existingLease) {
            return existingLease;
          }
        }

        const offer = await db.diskOffer.findUnique({
          where: { id: input.offerId },
          include: { worker: true },
        });
        if (!offer || offer.status !== OfferStatus.ACTIVE) {
          throw new AppError(404, 'NOT_FOUND', 'Active disk offer not found');
        }
        if (offer.worker.status !== WorkerStatus.ONLINE) {
          throw new AppError(409, 'INVALID_STATE', 'Target worker is not currently online');
        }
        if (
          input.durationSec < offer.minDurationSec ||
          input.durationSec > offer.maxDurationSec
        ) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `Duration must be between ${offer.minDurationSec}s and ${offer.maxDurationSec}s`,
          );
        }

        const activeLeases = await db.diskSliceLease.aggregate({
          where: {
            offerId: offer.id,
            status: {
              in: [
                DiskSliceStatus.PROVISIONING,
                DiskSliceStatus.ACTIVE,
                DiskSliceStatus.RELEASING,
              ],
            },
          },
          _sum: { sizeGb: true },
        });
        const usedGb = activeLeases._sum.sizeGb ?? 0;
        if (usedGb + input.sizeGb > offer.diskGbAllocated) {
          throw new AppError(
            409,
            'CONFLICT',
            'Requested disk slice exceeds remaining unallocated offer capacity',
          );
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
        const expiresAt = new Date(now.getTime() + input.durationSec * 1000);
        const quotaBytes = BigInt(input.sizeGb) * BYTES_PER_GB;

        const createdLease = await db.diskSliceLease.create({
          data: {
            consumerId: consumer.id,
            offerId: offer.id,
            workerId: offer.workerId,
            status: DiskSliceStatus.PROVISIONING,
            sizeGb: input.sizeGb,
            quotaBytes,
            usedBytes: 0n,
            consumerPublicKey: input.consumerPublicKey,
            maxBudgetCents,
            heldAmountCents: maxBudgetCents,
            hourlyRateCents: offer.pricePerHourCents,
            billingStatus: BillingStatus.HELD,
            expiresAt,
          },
        });

        const entryGroupId = randomUUID();
        await db.transaction.create({
          data: {
            walletId: wallet.id,
            diskLeaseId: createdLease.id,
            type: TransactionType.ESCROW_HOLD,
            status: TransactionStatus.COMPLETED,
            amountCents: maxBudgetCents,
            balanceAfterCents: wallet.availableCents,
            idempotencyKey: input.idempotencyKey,
            description: `Escrow hold for disk slice ${createdLease.id}`,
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

        return createdLease;
      });

      res.status(201).json({ data: toDiskLeaseDto(lease) });
    }),
  );

  // Consumer lists their disk-slice leases.
  router.get(
    '/leases',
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

      const leases = await prisma.diskSliceLease.findMany({
        where: { consumerId: consumer.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.status(200).json({ data: leases.map(toDiskLeaseDto) });
    }),
  );

  // Authenticated worker polls for pending PROVISIONING or RELEASING disk-slice tasks.
  router.get(
    '/leases/worker/pending',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }

      const leases = await prisma.diskSliceLease.findMany({
        where: {
          workerId: device.workerId,
          status: { in: [DiskSliceStatus.PROVISIONING, DiskSliceStatus.RELEASING] },
        },
        include: {
          worker: { select: { wgTunnelIp: true } },
        },
        orderBy: { createdAt: 'asc' },
      });

      const commands: PendingDiskSliceCommandDto[] = leases.map((lease) => ({
        leaseId: lease.id,
        action: lease.status === DiskSliceStatus.PROVISIONING ? 'PROVISION' : 'RELEASE',
        sizeGb: lease.sizeGb,
        quotaBytes: lease.quotaBytes.toString(),
        consumerPublicKey: lease.consumerPublicKey,
        wgTunnelIp: lease.worker.wgTunnelIp,
        expiresAt: lease.expiresAt.toISOString(),
      }));

      res.status(200).json({ data: commands });
    }),
  );

  // Consumer fetches a single disk-slice lease.
  router.get(
    '/leases/:id',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const leaseId = requireParam(req, 'id');

      const consumer = await prisma.consumerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!consumer) {
        throw new AppError(403, 'FORBIDDEN', 'Consumer profile required');
      }

      const lease = await prisma.diskSliceLease.findUnique({ where: { id: leaseId } });
      if (!lease || lease.consumerId !== consumer.id) {
        throw new AppError(404, 'NOT_FOUND', 'Disk slice lease not found');
      }
      res.status(200).json({ data: toDiskLeaseDto(lease) });
    }),
  );

  // Consumer requests termination of an active or provisioning disk-slice lease.
  router.post(
    '/leases/:id/terminate',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const authUser = req.authUser;
      if (!authUser) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const leaseId = requireParam(req, 'id');

      const consumer = await prisma.consumerProfile.findUnique({
        where: { userId: authUser.userId },
      });
      if (!consumer) {
        throw new AppError(403, 'FORBIDDEN', 'Consumer profile required');
      }

      const lease = await prisma.diskSliceLease.findUnique({ where: { id: leaseId } });
      if (!lease || lease.consumerId !== consumer.id) {
        throw new AppError(404, 'NOT_FOUND', 'Disk slice lease not found');
      }

      if (lease.status === DiskSliceStatus.PROVISIONING) {
        const refunded = await settleDiskLeaseInDb({
          leaseId: lease.id,
          targetStatus: DiskSliceStatus.TERMINATED,
          charge: false,
        });
        res.status(200).json({ data: toDiskLeaseDto(refunded) });
        return;
      }

      if (lease.status !== DiskSliceStatus.ACTIVE) {
        throw new AppError(409, 'INVALID_STATE', 'Only PROVISIONING or ACTIVE leases can terminate');
      }

      const releasing = await prisma.diskSliceLease.update({
        where: { id: lease.id },
        data: {
          status: DiskSliceStatus.RELEASING,
          terminatedAt: new Date(),
        },
      });
      res.status(200).json({ data: toDiskLeaseDto(releasing) });
    }),
  );

  // Worker reports that a loopback disk slice was formatted, mounted, and exposed over SFTP.
  router.post(
    '/leases/:id/provisioned',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }
      const leaseId = requireParam(req, 'id');
      const input = parseWithSchema(reportDiskProvisionedSchema, req.body);

      const lease = await prisma.diskSliceLease.findUnique({ where: { id: leaseId } });
      if (!lease || lease.workerId !== device.workerId) {
        throw new AppError(404, 'NOT_FOUND', 'Disk slice lease not found for worker');
      }
      if (lease.status !== DiskSliceStatus.PROVISIONING) {
        throw new AppError(409, 'INVALID_STATE', 'Lease is not in PROVISIONING state');
      }

      if (!input.succeeded) {
        const failed = await settleDiskLeaseInDb({
          leaseId: lease.id,
          targetStatus: DiskSliceStatus.FAILED,
          charge: false,
          errorMessage: input.errorMessage ?? 'Provider failed to provision disk slice',
        });
        res.status(200).json({ data: toDiskLeaseDto(failed) });
        return;
      }

      if (!input.sftpHost || !input.sftpPort || !input.sftpUsername) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'sftpHost, sftpPort, and sftpUsername are required when succeeded=true',
        );
      }

      const active = await prisma.diskSliceLease.update({
        where: { id: lease.id },
        data: {
          status: DiskSliceStatus.ACTIVE,
          sftpHost: input.sftpHost,
          sftpPort: input.sftpPort,
          sftpUsername: input.sftpUsername,
          sftpRemotePath: input.sftpRemotePath ?? '/data',
          loopbackPath: input.loopbackPath ?? null,
          mountPath: input.mountPath ?? null,
          ...(input.quotaBytes !== undefined ? { quotaBytes: input.quotaBytes } : {}),
          ...(input.usedBytes !== undefined ? { usedBytes: input.usedBytes } : {}),
          provisionedAt: new Date(),
        },
      });

      res.status(200).json({ data: toDiskLeaseDto(active) });
    }),
  );

  // Worker reports periodic filesystem usage for an active disk slice.
  router.post(
    '/leases/:id/usage',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }
      const leaseId = requireParam(req, 'id');
      const input = parseWithSchema(reportDiskUsageSchema, req.body);

      const lease = await prisma.diskSliceLease.findUnique({ where: { id: leaseId } });
      if (!lease || lease.workerId !== device.workerId) {
        throw new AppError(404, 'NOT_FOUND', 'Disk slice lease not found for worker');
      }
      if (lease.status !== DiskSliceStatus.ACTIVE) {
        throw new AppError(409, 'INVALID_STATE', 'Lease is not ACTIVE');
      }

      const updated = await prisma.diskSliceLease.update({
        where: { id: lease.id },
        data: {
          usedBytes: input.usedBytes,
          ...(input.quotaBytes !== undefined ? { quotaBytes: input.quotaBytes } : {}),
        },
      });
      res.status(200).json({ data: toDiskLeaseDto(updated) });
    }),
  );

  // Worker confirms loopback unmount + image deletion and triggers final escrow settlement.
  router.post(
    '/leases/:id/released',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }
      const leaseId = requireParam(req, 'id');
      const input = parseWithSchema(reportDiskReleasedSchema, req.body);

      const lease = await prisma.diskSliceLease.findUnique({ where: { id: leaseId } });
      if (!lease || lease.workerId !== device.workerId) {
        throw new AppError(404, 'NOT_FOUND', 'Disk slice lease not found for worker');
      }
      if (
        lease.status !== DiskSliceStatus.RELEASING &&
        lease.status !== DiskSliceStatus.ACTIVE
      ) {
        throw new AppError(409, 'INVALID_STATE', 'Lease is not ACTIVE or RELEASING');
      }

      const settled = await settleDiskLeaseInDb({
        leaseId: lease.id,
        targetStatus: DiskSliceStatus.TERMINATED,
        charge: true,
        ...(input.errorMessage !== undefined ? { errorMessage: input.errorMessage } : {}),
      });
      res.status(200).json({ data: toDiskLeaseDto(settled) });
    }),
  );

  return router;
}
