# `packages/db/prisma/schema.prisma` Guide

**File:** [`packages/db/prisma/schema.prisma`](../../../../../packages/db/prisma/schema.prisma)

## Purpose
Defines the authoritative Prisma ORM schema (backed locally by SQLite `file:./dev.db`) for the rentM / Compute Network control plane, worker fleet, disk-slice storage offers/leases, job execution lifecycle, and double-entry billing.

## Domain Breakdown
1. **Identity & Profiles (`User`, `ProviderProfile`, `ConsumerProfile`, `UserRole`)**:
   - Separates authentication identity (`User`) from provider and consumer role metadata using UUID string primary keys (`@default(uuid())`).
2. **Workers, WireGuard & Hardware (`Worker`, `WorkerStatus`, `DeviceCredential`, `HardwareSpec`)**:
   - `DeviceCredential` stores `secretHash` and `enrollmentTokenHash` rather than plaintext secrets.
   - `Worker` stores `wgPublicKey`, `wgTunnelIp`, and `wgLastHandshakeAt` so the control plane knows how to route consumers to a provider's outbound WireGuard tunnel.
   - `HardwareSpec` tracks CPU, RAM, and `diskAvailableGb` reported via heartbeats.
3. **Disk Slices (`DiskOffer`, `DiskSliceLease`, `DiskSliceStatus`)**:
   - `DiskOffer` publishes available storage capacity (`diskGbAllocated`) and hourly pricing (`pricePerHourCents`).
   - `DiskSliceLease` tracks the full storage lifecycle (`PROVISIONING -> ACTIVE -> RELEASING -> TERMINATED` or `FAILED`), consumer SSH public key (`consumerPublicKey`), `quotaBytes` & `usedBytes` as `BigInt`, SFTP endpoint metadata (`sftpHost`, `sftpPort`, `sftpUsername`, `sftpRemotePath`), and escrow/settlement fields (`heldAmountCents`, `grossAmountCents`, `platformFeeCents`, `providerNetCents`, `billingStatus`).
4. **Wallets & Double-Entry Ledger (`Wallet`, `Transaction`, `LedgerEntry`, `JobBillingRecord`)**:
   - Stores all monetary amounts in integer cents (`BigInt`) to avoid floating-point rounding drift.
   - `Wallet` separates `availableCents` from `heldCents` (escrow reserved for active jobs or disk leases).
   - `Transaction` enforces `idempotencyKey @unique`, links to either `jobId` or `diskLeaseId`, and includes `DISK_LEASE_PAYMENT` alongside `ESCROW_HOLD`, `ESCROW_RELEASE`, and `REFUND`.
   - `LedgerEntry` links balanced `DEBIT` and `CREDIT` rows via `entryGroupId`.
5. **Batch Jobs, Fencing & Artifacts (`Job`, `JobAssignment`, `JobArtifact`)**:
   - `JobAssignment` enforces `@@unique([jobId, fencingToken])` so stale workers holding an expired lease cannot overwrite state.

## Further Learning (Docs & Video)
- **Prisma Quickstart with SQLite**: https://www.prisma.io/docs/getting-started/quickstart
- **Prisma Schema Reference (Enums, Relations, BigInt)**: https://www.prisma.io/docs/orm/prisma-schema/data-model/models
- **Prisma Migrate Workflow**: https://www.prisma.io/docs/orm/prisma-migrate/understanding-prisma-migrate
- **Video Search — Prisma ORM & SQLite Tutorial**: https://www.youtube.com/results?search_query=prisma+orm+sqlite+tutorial
