# `apps/api/src/modules/scheduler/reaper.ts` Guide

**File:** [`apps/api/src/modules/scheduler/reaper.ts`](../../../../../../../apps/api/src/modules/scheduler/reaper.ts)

## Purpose
Implements `reapStaleWorkersAndLeases()` to mark silent workers `OFFLINE` after `WORKER_OFFLINE_THRESHOLD_SEC` and re-queue jobs whose assignment leases have expired.
