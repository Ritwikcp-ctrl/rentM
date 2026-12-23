# `apps/api/src/modules/jobs/jobs.router.ts` Guide

**File:** [`apps/api/src/modules/jobs/jobs.router.ts`](../../../../../../../apps/api/src/modules/jobs/jobs.router.ts)

## Purpose
Implements `/api/v1/jobs` endpoints for batch job submission, auto-matching, egress policy validation, fencing-token assignment claiming, artifact upload/download, and redundant deterministic verification with double-entry escrow settlement.

## Batch Job Lifecycle & Integrity Features
1. **Per-Job-Type Egress Policy (`validateEgressAllowlistForJobType`)**:
   - Rejects wildcard entries (`*`, `0.0.0.0/0`, `::/0`).
   - Enforces strict empty allowlists (deny-all egress) for `OFFLINE_BATCH` and `DETERMINISTIC_COMPUTE`, permitting explicit host allowlists only for `ARTIFACT_PIPELINE`.
2. **Offer Matching & Claiming (`POST /`, `POST /claim`)**:
   - `offerId` is optional on submission; if omitted, the control plane matches the cheapest active offer on an `ONLINE` worker meeting CPU, RAM, and disk requirements.
   - `POST /claim` assigns monotonic `fencingToken` leases and prevents the same worker from claiming two slots of a redundant job.
3. **2-Provider Redundant Execution (`POST /:id/complete`)**:
   - When `deterministic: true` (`redundancyCount = 2`), the job runs twice on two distinct providers.
   - The first completion saves `outputSha256` and waits (`settlement: null`); the second completion compares `outputSha256` from both providers:
     - **Match**: sets `verifiedOutputSha256`, marks `COMPLETED`, and splits `providerNetCents` between both providers in balanced double-entry ledger entries.
     - **Mismatch**: marks `FAILED` and refunds 100% of escrow to the consumer.

## Further Learning (Docs & Video)
- **Martin Kleppmann — How to do distributed locking (Fencing Tokens)**: https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html
- **Prisma Interactive Transactions**: https://www.prisma.io/docs/orm/prisma-client/queries/transactions
- **Video Search — Idempotency Keys & Distributed Settlement**: https://www.youtube.com/results?search_query=idempotency+keys+payment+systems
