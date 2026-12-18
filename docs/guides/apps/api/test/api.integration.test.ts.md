# `apps/api/test/api.integration.test.ts` Guide

**File:** [`apps/api/test/api.integration.test.ts`](../../../../../apps/api/test/api.integration.test.ts)

## Purpose
End-to-end HTTP integration test exercising auth, worker enrollment & heartbeats, resource offers, idempotent deposits, job submission & escrow holds, worker claiming, fencing token enforcement, double-entry billing settlement, and stale-worker reaping against the real SQLite Prisma database.
