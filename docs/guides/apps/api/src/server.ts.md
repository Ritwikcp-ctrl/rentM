# `apps/api/src/server.ts` Guide

**File:** [`apps/api/src/server.ts`](../../../../../apps/api/src/server.ts)

## Purpose
Bootstraps the `@compute/api` HTTP server on `127.0.0.1:API_PORT`, runs the periodic heartbeat/lease reaper loop, and disconnects Prisma cleanly on `SIGINT`/`SIGTERM`.
