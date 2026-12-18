import { AssignmentStatus, JobStatus, WorkerStatus, prisma } from '@compute/db';

export interface ReapResult {
  offlinedWorkers: number;
  expiredAssignments: number;
}

/**
 * Mark workers whose last heartbeat exceeded the offline threshold as OFFLINE
 * and expire stale job assignments so jobs can be rescheduled.
 */
export async function reapStaleWorkersAndLeases(
  offlineThresholdSec: number,
  now = new Date(),
): Promise<ReapResult> {
  const cutoff = new Date(now.getTime() - offlineThresholdSec * 1000);

  const offlined = await prisma.worker.updateMany({
    where: {
      status: { in: [WorkerStatus.ONLINE, WorkerStatus.BUSY] },
      OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lt: cutoff } }],
    },
    data: {
      status: WorkerStatus.OFFLINE,
    },
  });

  const staleAssignments = await prisma.jobAssignment.findMany({
    where: {
      status: { in: [AssignmentStatus.OFFERED, AssignmentStatus.LEASED, AssignmentStatus.RUNNING] },
      leaseExpiresAt: { lt: now },
    },
    select: { id: true, jobId: true },
  });

  if (staleAssignments.length > 0) {
    const assignmentIds = staleAssignments.map((a) => a.id);
    const jobIds = staleAssignments.map((a) => a.jobId);

    await prisma.$transaction([
      prisma.jobAssignment.updateMany({
        where: { id: { in: assignmentIds } },
        data: {
          status: AssignmentStatus.EXPIRED,
          failureReason: 'Worker lease expired before completion',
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
  }

  return {
    offlinedWorkers: offlined.count,
    expiredAssignments: staleAssignments.length,
  };
}
