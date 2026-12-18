# `packages/db/test/db.integration.test.ts` Guide

**File:** [`packages/db/test/db.integration.test.ts`](../../../../../packages/db/test/db.integration.test.ts)

## Purpose
Provides an automated Prisma ORM (SQLite) integration test verifying that `@compute/db` migrations, constraints, and Prisma client types work end-to-end against `file:./dev.db`.

## What It Verifies
1. **Connectivity**: Runs a raw SQLite query (`SELECT 1 AS ok, sqlite_version()`) via Prisma ORM to confirm database connectivity.
2. **Full Domain Graph**: Creates `User`, `ProviderProfile`, `ConsumerProfile`, `Worker`, `DeviceCredential`, `HardwareSpec`, `ResourceOffer`, `Job`, `JobAssignment`, `JobArtifact`, `Wallet`, `Transaction`, `LedgerEntry`, and `JobBillingRecord`.
3. **Fencing Token Constraint**: Asserts that inserting a duplicate `(jobId, fencingToken)` into `JobAssignment` fails with Prisma error `P2002`.
4. **Double-Entry & Idempotency**: Executes an atomic `$transaction` moving funds from `availableCents` to `heldCents`, asserts balanced `DEBIT`/`CREDIT` `LedgerEntry` totals, and verifies duplicate `idempotencyKey` rejection (`P2002`).
5. **Cleanup**: Removes all created records in `after()` in reverse dependency order so repeated test runs stay clean.
