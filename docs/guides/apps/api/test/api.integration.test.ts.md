# `apps/api/test/api.integration.test.ts` Guide

**File:** [`apps/api/test/api.integration.test.ts`](../../../../../../apps/api/test/api.integration.test.ts)

## Purpose
End-to-end HTTP + SQLite integration tests for `@compute/api` using an ephemeral Express server and real Prisma database queries:
1. Full compute job lifecycle (auth, worker enrollment, heartbeat, offer search, wallet deposit, job submission, input/output artifacts, fenced completion, cancel refund, heartbeat reaper).
2. **Full Disk-Slice Lifecycle**:
   - Registers provider & consumer, enrolls worker, sends heartbeat with WireGuard `wgPublicKey` & `wgTunnelIp`.
   - Publishes a 10 GB disk-slice offer (`POST /api/v1/disk/offers`).
   - Consumer rents 10 GB slice with OpenSSH public key (`POST /api/v1/disk/leases`), holding escrow.
   - Verifies oversubscription protection (`409 CONFLICT` when requesting 1 GB beyond the 10 GB capacity).
   - Worker polls `GET /api/v1/disk/leases/worker/pending`, reports SFTP endpoint (`POST .../provisioned`), reports 1 GB usage (`POST .../usage`), consumer terminates (`POST .../terminate`), and worker confirms release (`POST .../released`) triggering double-entry billing settlement.

## Further Learning (Docs & Video)
- **Node.js `node:test` Integration Testing**: https://nodejs.org/api/test.html
- **Prisma Integration Testing Best Practices**: https://www.prisma.io/docs/orm/prisma-client/testing/integration-testing
