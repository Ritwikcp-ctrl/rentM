# `packages/db/src/client.ts` Guide

**File:** [`packages/db/src/client.ts`](../../../../../packages/db/src/client.ts)

## Purpose
Instantiates and manages the shared `PrismaClient` singleton for the control plane and background workers.

## Design Notes
- **`createPrismaClient()`**: Configures warning/error logging in development and error-only logging in production.
- **Singleton via `globalThis`**: Caches `prisma` on `globalThis.__computePrisma` outside production so hot-reloading dev servers do not exhaust PostgreSQL connection pools.
- **`disconnectPrisma()`**: Exposes an explicit shutdown hook for graceful server and test teardown.
