# `apps/api/src/modules/scheduler/reaper.ts` Guide

**File:** [`apps/api/src/modules/scheduler/reaper.ts`](../../../../../../../apps/api/src/modules/scheduler/reaper.ts)

## Purpose
Implements `reapStaleWorkersAndLeases` to handle crashed/killed worker agents and expired leases:
1. Computes missed heartbeats from `lastHeartbeatAt` and `heartbeatIntervalSec`; after `>= 3` missed heartbeats (`maxMissedHeartbeats = 3`), marks the worker `DEGRADED` and records `missedHeartbeats`.
2. Immediately expires active `JobAssignment` leases held by `DEGRADED` workers (or past `leaseExpiresAt`) and returns interrupted jobs back to `QUEUED` so another healthy worker can claim and complete them without hanging.
3. Marks expired `ACTIVE` `DiskSliceLease` entries as `RELEASING`.

## Further Learning (Docs & Video)
- **Kubernetes / Distributed Heartbeat & Lease Patterns**: https://kubernetes.io/docs/concepts/architecture/nodes/#heartbeats
- **Video Search — Heartbeats & Failure Detectors in Distributed Systems**: https://www.youtube.com/results?search_query=distributed+systems+heartbeat+failure+detector
