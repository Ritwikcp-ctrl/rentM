import { Router } from 'express';
import { OfferStatus, WorkerStatus, prisma } from '@compute/db';
import type { ResourceOfferDto } from '@compute/shared-types';
import {
  createOfferSchema,
  listOffersQuerySchema,
  updateOfferSchema,
} from '@compute/validation';
import type { AppConfig } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseWithSchema, requireParam } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';

function toOfferDto(offer: {
  id: string;
  workerId: string;
  title: string;
  description: string | null;
  cpuCoresAllocated: number;
  ramMbAllocated: number;
  diskGbAllocated: number;
  gpuCountAllocated: number;
  pricePerHourCents: number;
  currency: string;
  minDurationSec: number;
  maxDurationSec: number;
  status: OfferStatus;
}): ResourceOfferDto {
  return {
    id: offer.id,
    workerId: offer.workerId,
    title: offer.title,
    description: offer.description,
    cpuCoresAllocated: offer.cpuCoresAllocated,
    ramMbAllocated: offer.ramMbAllocated,
    diskGbAllocated: offer.diskGbAllocated,
    gpuCountAllocated: offer.gpuCountAllocated,
    pricePerHourCents: offer.pricePerHourCents,
    currency: offer.currency,
    minDurationSec: offer.minDurationSec,
    maxDurationSec: offer.maxDurationSec,
    status: offer.status,
  };
}

export function createResourcesRouter(config: AppConfig): Router {
  const router = Router();

  // Public marketplace search across active offers on online workers.
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const query = parseWithSchema(listOffersQuerySchema, req.query);

      const offers = await prisma.resourceOffer.findMany({
        where: {
          status: OfferStatus.ACTIVE,
          worker: { status: WorkerStatus.ONLINE },
          ...(query.minCpuCores !== undefined
            ? { cpuCoresAllocated: { gte: query.minCpuCores } }
            : {}),
          ...(query.minRamMb !== undefined ? { ramMbAllocated: { gte: query.minRamMb } } : {}),
          ...(query.minGpuCount !== undefined
            ? { gpuCountAllocated: { gte: query.minGpuCount } }
            : {}),
          ...(query.maxPricePerHourCents !== undefined
            ? { pricePerHourCents: { lte: query.maxPricePerHourCents } }
            : {}),
        },
        orderBy: { pricePerHourCents: 'asc' },
      });

      res.status(200).json({ data: offers.map(toOfferDto) });
    }),
  );

  // Provider lists all offers across their own workers (active, paused, or archived).
  router.get(
    '/mine',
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

      const offers = await prisma.resourceOffer.findMany({
        where: { worker: { providerId: provider.id } },
        orderBy: { createdAt: 'desc' },
      });

      res.status(200).json({ data: offers.map(toOfferDto) });
    }),
  );

  // Provider publishes a resource offer backed by one of their workers.
  router.post(
    '/',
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
        throw new AppError(403, 'FORBIDDEN', 'Provider profile required to create offers');
      }

      const input = parseWithSchema(createOfferSchema, req.body);
      const worker = await prisma.worker.findUnique({
        where: { id: input.workerId },
        include: { hardwareSpec: true },
      });
      if (!worker || worker.providerId !== provider.id) {
        throw new AppError(404, 'NOT_FOUND', 'Worker not found for this provider');
      }

      if (worker.hardwareSpec) {
        if (
          input.cpuCoresAllocated > worker.hardwareSpec.cpuCores ||
          input.ramMbAllocated > worker.hardwareSpec.ramTotalMb ||
          input.gpuCountAllocated > worker.hardwareSpec.gpuCount
        ) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Offer allocation exceeds worker reported hardware capacity',
          );
        }
      }

      const offer = await prisma.resourceOffer.create({
        data: {
          workerId: worker.id,
          title: input.title,
          description: input.description ?? null,
          cpuCoresAllocated: input.cpuCoresAllocated,
          ramMbAllocated: input.ramMbAllocated,
          diskGbAllocated: input.diskGbAllocated,
          gpuCountAllocated: input.gpuCountAllocated,
          pricePerHourCents: input.pricePerHourCents,
          minDurationSec: input.minDurationSec,
          maxDurationSec: input.maxDurationSec,
        },
      });

      res.status(201).json({ data: toOfferDto(offer) });
    }),
  );

  // Provider updates pricing or pauses/archives one of their offers.
  router.patch(
    '/:id',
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

      const existing = await prisma.resourceOffer.findUnique({
        where: { id: offerId },
        include: { worker: { select: { providerId: true } } },
      });
      if (!existing || existing.worker.providerId !== provider.id) {
        throw new AppError(404, 'NOT_FOUND', 'Offer not found');
      }

      const input = parseWithSchema(updateOfferSchema, req.body);
      const statusMap: Record<'ACTIVE' | 'PAUSED' | 'ARCHIVED', OfferStatus> = {
        ACTIVE: OfferStatus.ACTIVE,
        PAUSED: OfferStatus.PAUSED,
        ARCHIVED: OfferStatus.ARCHIVED,
      };

      const updated = await prisma.resourceOffer.update({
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

      res.status(200).json({ data: toOfferDto(updated) });
    }),
  );

  return router;
}
