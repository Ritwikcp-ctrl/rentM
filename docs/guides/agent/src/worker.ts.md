# `agent/src/worker.ts` Guide

**File:** [`agent/src/worker.ts`](../../../../agent/src/worker.ts)

## Purpose
Implements `WorkerAgent`, orchestrating enrollment, periodic heartbeats (`ONLINE` / `BUSY` + WireGuard & gVisor capability reporting), disk-slice provisioning/release (`syncDiskSlicesOnce`), and batch job execution (`pollAndExecuteOnce`).

When `executionMode` is `'gvisor'` (or `'auto'` when `runsc` is present), `pollAndExecuteOnce` delegates to `executeBatchContainerJob` (`--runtime=runsc`, cgroup v2, deny-by-default egress) and reports `outputSha256` and `runtimeUsed` back to `/api/v1/jobs/:id/complete` for redundant hash verification.

## Further Learning (Docs & Video)
- **gVisor User Guide**: https://gvisor.dev/docs/
- **Linux cgroup v2 Docs**: https://docs.kernel.org/admin-guide/cgroup-v2.html
- **Node.js `timers` & Graceful Shutdown**: https://nodejs.org/api/timers.html
