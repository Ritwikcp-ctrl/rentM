import { Router } from 'express';
import { WorkerStatus, prisma } from '@compute/db';
import type { HardwareSpecDto, WorkerSummaryDto } from '@compute/shared-types';
import { createWorkerSchema, enrollWorkerSchema, heartbeatSchema } from '@compute/validation';
import type { AppConfig } from '../../config/env.js';
import { generateRandomToken, sha256Hex } from '../../lib/crypto.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseWithSchema } from '../../lib/validate.js';
import { requireAuth, requireDeviceAuth } from '../../middleware/auth.js';

function toWorkerSummaryDto(worker: {
  id: string;
  name: string;
  status: WorkerStatus;
  missedHeartbeats: number;
  os: string | null;
  arch: string | null;
  agentVersion: string | null;
  lastHeartbeatAt: Date | null;
  enrolledAt: Date | null;
  wgPublicKey: string | null;
  wgTunnelIp: string | null;
  wgLastHandshakeAt: Date | null;
  hardwareSpec?: {
    cpuModel: string;
    cpuCores: number;
    cpuThreads: number;
    ramTotalMb: number;
    ramAvailableMb: number;
    diskTotalGb: number;
    diskAvailableGb: number;
    gpuCount: number;
    gpuModel: string | null;
    gpuVramMb: number | null;
    runtimeVersion: string | null;
    supportsGvisor: boolean;
    reportedAt: Date;
  } | null;
}): WorkerSummaryDto {
  const hw: HardwareSpecDto | null = worker.hardwareSpec
    ? {
        cpuModel: worker.hardwareSpec.cpuModel,
        cpuCores: worker.hardwareSpec.cpuCores,
        cpuThreads: worker.hardwareSpec.cpuThreads,
        ramTotalMb: worker.hardwareSpec.ramTotalMb,
        ramAvailableMb: worker.hardwareSpec.ramAvailableMb,
        diskTotalGb: worker.hardwareSpec.diskTotalGb,
        diskAvailableGb: worker.hardwareSpec.diskAvailableGb,
        gpuCount: worker.hardwareSpec.gpuCount,
        gpuModel: worker.hardwareSpec.gpuModel,
        gpuVramMb: worker.hardwareSpec.gpuVramMb,
        runtimeVersion: worker.hardwareSpec.runtimeVersion,
        supportsGvisor: worker.hardwareSpec.supportsGvisor,
        reportedAt: worker.hardwareSpec.reportedAt.toISOString(),
      }
    : null;

  return {
    id: worker.id,
    name: worker.name,
    status: worker.status,
    missedHeartbeats: worker.missedHeartbeats,
    os: worker.os,
    arch: worker.arch,
    agentVersion: worker.agentVersion,
    lastHeartbeatAt: worker.lastHeartbeatAt?.toISOString() ?? null,
    enrolledAt: worker.enrolledAt?.toISOString() ?? null,
    wgPublicKey: worker.wgPublicKey,
    wgTunnelIp: worker.wgTunnelIp,
    wgLastHandshakeAt: worker.wgLastHandshakeAt?.toISOString() ?? null,
    hardwareSpec: hw,
  };
}

export function createWorkersRouter(config: AppConfig): Router {
  const router = Router();

  // Provider registers a new worker slot and receives a one-time enrollment token.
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
        throw new AppError(403, 'FORBIDDEN', 'Provider profile required to register workers');
      }

      const input = parseWithSchema(createWorkerSchema, req.body);
      const enrollmentToken = generateRandomToken(24);
      const deviceId = `dev_${generateRandomToken(12)}`;
      const placeholderSecret = generateRandomToken(32);

      const worker = await prisma.worker.create({
        data: {
          providerId: provider.id,
          name: input.name,
          status: WorkerStatus.PENDING_ENROLLMENT,
          deviceCredential: {
            create: {
              deviceId,
              secretHash: sha256Hex(placeholderSecret),
              enrollmentTokenHash: sha256Hex(enrollmentToken),
              enrollmentExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
            },
          },
        },
      });

      res.status(201).json({
        data: {
          worker: toWorkerSummaryDto(worker),
          enrollmentToken,
        },
      });
    }),
  );

  // Provider lists all workers belonging to their profile.
  router.get(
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
        throw new AppError(403, 'FORBIDDEN', 'Provider profile required');
      }

      const workers = await prisma.worker.findMany({
        where: { providerId: provider.id },
        include: { hardwareSpec: true },
        orderBy: { createdAt: 'desc' },
      });

      res.status(200).json({ data: workers.map(toWorkerSummaryDto) });
    }),
  );

  // Worker agent exchanges a one-time enrollment token for permanent device credentials.
  router.post(
    '/enroll',
    asyncHandler(async (req, res) => {
      const input = parseWithSchema(enrollWorkerSchema, req.body);
      const tokenHash = sha256Hex(input.enrollmentToken);

      const credential = await prisma.deviceCredential.findFirst({
        where: {
          enrollmentTokenHash: tokenHash,
          revokedAt: null,
        },
      });
      if (!credential) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid enrollment token');
      }
      if (credential.enrollmentExpiresAt && credential.enrollmentExpiresAt < new Date()) {
        throw new AppError(401, 'UNAUTHORIZED', 'Enrollment token expired');
      }

      const deviceSecret = generateRandomToken(32);
      const now = new Date();

      const [, updatedWorker] = await prisma.$transaction([
        prisma.deviceCredential.update({
          where: { id: credential.id },
          data: {
            secretHash: sha256Hex(deviceSecret),
            enrollmentTokenHash: null,
            enrollmentExpiresAt: null,
            lastUsedAt: now,
          },
        }),
        prisma.worker.update({
          where: { id: credential.workerId },
          data: {
            hostname: input.hostname,
            os: input.os,
            arch: input.arch,
            agentVersion: input.agentVersion,
            status: WorkerStatus.ONLINE,
            enrolledAt: now,
            lastHeartbeatAt: now,
          },
        }),
      ]);

      res.status(200).json({
        data: {
          worker: toWorkerSummaryDto(updatedWorker),
          deviceId: credential.deviceId,
          deviceSecret,
        },
      });
    }),
  );

  // Worker agent sends periodic heartbeats and optional hardware inventory updates.
  router.post(
    '/heartbeat',
    requireDeviceAuth,
    asyncHandler(async (req, res) => {
      const device = req.authDevice;
      if (!device) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing device context');
      }

      const input = parseWithSchema(heartbeatSchema, req.body);
      const now = new Date();
      const statusMap: Record<'ONLINE' | 'BUSY' | 'DRAINING', WorkerStatus> = {
        ONLINE: WorkerStatus.ONLINE,
        BUSY: WorkerStatus.BUSY,
        DRAINING: WorkerStatus.DRAINING,
      };

      const worker = await prisma.$transaction(async (db) => {
        if (input.hardware) {
          const hw = input.hardware;
          await db.hardwareSpec.upsert({
            where: { workerId: device.workerId },
            create: {
              workerId: device.workerId,
              cpuModel: hw.cpuModel,
              cpuCores: hw.cpuCores,
              cpuThreads: hw.cpuThreads,
              ramTotalMb: hw.ramTotalMb,
              ramAvailableMb: hw.ramAvailableMb,
              diskTotalGb: hw.diskTotalGb,
              diskAvailableGb: hw.diskAvailableGb,
              gpuCount: hw.gpuCount,
              gpuModel: hw.gpuModel ?? null,
              gpuVramMb: hw.gpuVramMb ?? null,
              runtimeVersion: hw.runtimeVersion ?? null,
              supportsGvisor: hw.supportsGvisor,
              supportsNvidiaRuntime: hw.supportsNvidiaRuntime,
              reportedAt: now,
            },
            update: {
              cpuModel: hw.cpuModel,
              cpuCores: hw.cpuCores,
              cpuThreads: hw.cpuThreads,
              ramTotalMb: hw.ramTotalMb,
              ramAvailableMb: hw.ramAvailableMb,
              diskTotalGb: hw.diskTotalGb,
              diskAvailableGb: hw.diskAvailableGb,
              gpuCount: hw.gpuCount,
              gpuModel: hw.gpuModel ?? null,
              gpuVramMb: hw.gpuVramMb ?? null,
              runtimeVersion: hw.runtimeVersion ?? null,
              supportsGvisor: hw.supportsGvisor,
              supportsNvidiaRuntime: hw.supportsNvidiaRuntime,
              reportedAt: now,
            },
          });
        }

        return db.worker.update({
          where: { id: device.workerId },
          data: {
            status: statusMap[input.status],
            missedHeartbeats: 0,
            lastHeartbeatAt: now,
            ...(input.agentVersion !== undefined ? { agentVersion: input.agentVersion } : {}),
            ...(input.wgPublicKey !== undefined ? { wgPublicKey: input.wgPublicKey } : {}),
            ...(input.wgTunnelIp !== undefined
              ? { wgTunnelIp: input.wgTunnelIp, wgLastHandshakeAt: now }
              : {}),
          },
        });
      });

      res.status(200).json({ data: toWorkerSummaryDto(worker) });
    }),
  );

  return router;
}
