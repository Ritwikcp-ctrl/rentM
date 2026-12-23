import { AssignmentStatus, DiskSliceStatus, JobStatus, WorkerStatus, prisma } from '@compute/db';

export interface ReapResult {
  degradedWorkers: number;
  offlinedWorkers: number;
  expiredAssignments: number;
  requeuedJobs: number;
  expiredDiskLeases: number;
}

/**
 * Mark workers that miss >= maxMissedHeartbeats (default 3) as DEGRADED,
 * expire their active assignments so interrupted jobs are re-dispatched to healthy
 * workers without hanging, and mark expired disk leases as RELEASING.
 */
export async function reapStaleWorkersAndLeases(
  offlineThresholdSec: number,
  now = new Date(),
  heartbeatIntervalSec = Math.max(1, Math.floor(offlineThresholdSec / 3)),
  maxMissedHeartbeats = 3,
): Promise<ReapResult> {
  const degradedCutoff = new Date(now.getTime() - heartbeatIntervalSec * maxMissedHeartbeats * 1000);

  const staleWorkers = await prisma.worker.findMany({
    where: {
      status: { in: [WorkerStatus.ONLINE, WorkerStatus.BUSY] },
      OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lt: degradedCutoff } }],
    },
    select: { id: true, lastHeartbeatAt: true },
  });

  const degradedWorkerIds: string[] = [];
  for (const w of staleWorkers) {
    const missed = w.lastHeartbeatAt
      ? Math.max(
          maxMissedHeartbeats,
          Math.floor((now.getTime() - w.lastHeartbeatAt.getTime()) / (heartbeatIntervalSec * 1000)),
        )
      : maxMissedHeartbeats;

    await prisma.worker.update({
      where: { id: w.id },
      data: {
        status: WorkerStatus.DEGRADED,
        missedHeartbeats: missed,
      },
    });
    degradedWorkerIds.push(w.id);
  }

  const staleAssignments = await prisma.jobAssignment.findMany({
    where: {
      status: { in: [AssignmentStatus.OFFERED, AssignmentStatus.LEASED, AssignmentStatus.RUNNING] },
      OR: [
        { leaseExpiresAt: { lt: now } },
        ...(degradedWorkerIds.length > 0 ? [{ workerId: { in: degradedWorkerIds } }] : []),
      ],
    },
    select: { id: true, jobId: true },
  });

  let requeuedJobs = 0;
  if (staleAssignments.length > 0) {
    const assignmentIds = staleAssignments.map((a) => a.id);
    const jobIds = Array.from(new Set(staleAssignments.map((a) => a.jobId)));

    const [, requeued] = await prisma.$transaction([
      prisma.jobAssignment.updateMany({
        where: { id: { in: assignmentIds } },
        data: {
          status: AssignmentStatus.EXPIRED,
          failureReason: 'Worker marked DEGRADED after missed heartbeats or lease expiry',
        },
      }),
      prisma.job.updateMany({
        where: {
          id: { in: jobIds },
          status: { in: [JobStatus.ASSIGNED, JobStatus.PREPARING, JobStatus.RUNNING] },
        },
        data: {
          status: JobStatus.QUEUED,
        },
      }),
    ]);
    requeuedJobs = requeued.count;
  }

  const expiredDisk = await prisma.diskSliceLease.updateMany({
    where: {
      status: DiskSliceStatus.ACTIVE,
      expiresAt: { lt: now },
    },
    data: {
      status: DiskSliceStatus.RELEASING,
      terminatedAt: now,
    },
  });

  return {
    degradedWorkers: degradedWorkerIds.length,
    offlinedWorkers: degradedWorkerIds.length,
    expiredAssignments: staleAssignments.length,
    requeuedJobs,
    expiredDiskLeases: expiredDisk.count,
  };
}
