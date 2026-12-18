# `packages/db/prisma/schema.prisma` Guide

**File:** [`packages/db/prisma/schema.prisma`](../../../../../packages/db/prisma/schema.prisma)

## Purpose
Defines the authoritative Prisma ORM schema (backed locally by SQLite `file:./dev.db`) for the Compute Network control plane, worker fleet, marketplace offers, job execution lifecycle, and double-entry billing.

## Domain Breakdown
1. **Identity & Profiles (`User`, `ProviderProfile`, `ConsumerProfile`, `UserRole`)**:
   - Separates authentication identity (`User`) from provider and consumer role metadata so a single account can act as a provider, a consumer, or both.
   - Uses UUID string primary keys (`@default(uuid())`) across all tables for non-enumerable identifiers.
2. **Workers & Enrollment (`Worker`, `WorkerStatus`, `DeviceCredential`, `HardwareSpec`, `ResourceOffer`, `OfferStatus`)**:
   - `DeviceCredential` stores `secretHash` and `enrollmentTokenHash` rather than plaintext secrets.
   - `Worker` indexes `[status, lastHeartbeatAt]` so the heartbeat reaper can efficiently detect workers that miss heartbeats beyond `WORKER_OFFLINE_THRESHOLD_SEC`.
   - `HardwareSpec` tracks CPU, RAM, disk, and GPU capabilities plus local runtime version readiness.
   - `ResourceOffer` publishes allocatable capacity and hourly pricing (`pricePerHourCents`).
3. **Wallets & Double-Entry Ledger (`Wallet`, `Transaction`, `LedgerEntry`, `JobBillingRecord`)**:
   - Stores all monetary amounts in integer cents (`BigInt`) to avoid floating-point rounding drift.
   - `Wallet` separates `availableCents` from `heldCents` (escrow reserved for active jobs).
   - `Transaction` enforces `idempotencyKey @unique` to prevent duplicate charges or payouts on retries.
   - `LedgerEntry` links balanced `DEBIT` and `CREDIT` rows via `entryGroupId` across typed accounts (`CONSUMER_AVAILABLE`, `CONSUMER_ESCROW`, `PROVIDER_PAYABLE`, `PLATFORM_REVENUE`, `EXTERNAL_CLEARING`).
4. **Phase 4+ Jobs, Fencing & Artifacts (`Job`, `JobAssignment`, `JobArtifact`)**:
   - `Job` captures `imageRef`, JSON `command` arguments, resource limits, `timeoutSec`, and `maxBudgetCents`.
   - `JobAssignment` enforces `@@unique([jobId, fencingToken])` so stale workers holding an expired lease cannot overwrite state after a newer assignment takes over.
   - `JobArtifact` tracks `INPUT`, `OUTPUT`, and `LOG` objects stored in local storage (`objectKey @unique`).
