# `apps/api/src/modules/disk-slices/disk-slices.router.ts` Guide

**File:** [`apps/api/src/modules/disk-slices/disk-slices.router.ts`](../../../../../../../apps/api/src/modules/disk-slices/disk-slices.router.ts)

## Purpose
Implements the `/api/v1/disk/*` REST API for publishing disk-slice offers, renting isolated storage slices with prepaid wallet escrow, coordinating outbound-polling provider agents, tracking filesystem usage, and settling double-entry billing on release.

## Endpoints & Flow
1. **Marketplace & Provider Offer Endpoints**:
   - `GET /api/v1/disk/offers`: Public search across `ACTIVE` `DiskOffer` entries whose backing `Worker` is `ONLINE`, filtered by `minDiskGb` and `maxPricePerHourCents`.
   - `GET /api/v1/disk/offers/mine`: Provider lists all their own disk offers.
   - `POST /api/v1/disk/offers`: Provider publishes a disk offer after verifying `diskGbAllocated <= hardwareSpec.diskAvailableGb`.
   - `PATCH /api/v1/disk/offers/:id`: Provider updates price or transitions offer between `ACTIVE`, `PAUSED`, and `ARCHIVED`.
2. **Consumer Lease & Escrow Hold**:
   - `POST /api/v1/disk/leases`:
     - Uses `prisma.$transaction(...)` to sum existing `PROVISIONING | ACTIVE | RELEASING` leases on the offer and reject oversubscription (`409 CONFLICT`) before holding funds.
     - Atomically moves `maxBudgetCents` from `Wallet.availableCents` to `Wallet.heldCents`, creating a `DiskSliceLease` (`PROVISIONING`, `quotaBytes = sizeGb * 1024^3`) and balanced `LedgerEntry` rows (`CONSUMER_AVAILABLE` DEBIT, `CONSUMER_ESCROW` CREDIT).
     - Enforces `idempotencyKey` uniqueness so retried HTTP requests never double-charge.
   - `POST /api/v1/disk/leases/:id/terminate`:
     - If still `PROVISIONING`, refunds 100% of escrow immediately (`TERMINATED`).
     - If `ACTIVE`, marks `RELEASING` so the provider agent unmounts and deletes the backing loopback file before settlement.
3. **Outbound Worker Endpoints (`requireDeviceAuth`)**:
   - `GET /api/v1/disk/leases/worker/pending`: Worker polls for `PROVISIONING` or `RELEASING` slices assigned to it (no inbound ports needed on provider).
   - `POST /api/v1/disk/leases/:id/provisioned`: Transitions `PROVISIONING -> ACTIVE` with SFTP connection details (`sftpHost`, `sftpPort`, `sftpUsername`, `sftpRemotePath`), or transitions to `FAILED` with an automatic full escrow refund if provisioning failed.
   - `POST /api/v1/disk/leases/:id/usage`: Updates `usedBytes` and `quotaBytes` from provider `statfs` measurements.
   - `POST /api/v1/disk/leases/:id/released`: Calls `settleDiskLeaseInDb` after teardown—computes prorated hourly charge capped at `heldAmountCents`, deducts 10% platform fee, credits 90% to the provider's wallet, refunds unused escrow to the consumer, and writes balanced `LedgerEntry` rows.

## Key Concepts & Further Learning
- **Double-Entry Bookkeeping & Escrow**: Storing balances in integer cents (`BigInt`) and recording balanced `DEBIT`/`CREDIT` entries per `entryGroupId` guarantees zero floating-point drift and full auditability.
- **Prisma Interactive Transactions (`$transaction`)**: https://www.prisma.io/docs/orm/prisma-client/queries/transactions
- **Express 5 Routing & Async Error Handling**: https://expressjs.com/en/5x/api.html
- **Video Search — Double-Entry Ledger Design in SQL**: https://www.youtube.com/results?search_query=double+entry+accounting+database+design
