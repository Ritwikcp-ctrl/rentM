# `packages/db/src/index.ts` Guide

**File:** [`packages/db/src/index.ts`](../../../../../packages/db/src/index.ts)

## Purpose
Serves as the public barrel entrypoint for `@compute/db`.

## Exports
- Re-exports `prisma`, `createPrismaClient`, and `disconnectPrisma` from `./client.js`.
- Re-exports `Prisma`, `PrismaClient`, runtime enum objects (`JobStatus`, `WorkerStatus`, `TransactionType`, etc.), and all generated model types from `@prisma/client` so downstream packages only import from `@compute/db`.
