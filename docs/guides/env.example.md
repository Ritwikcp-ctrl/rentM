# `.env.example` Guide

**File:** [`.env.example`](../../.env.example)

## Purpose
Documents every environment variable required to run the Control Plane locally without Docker or external database servers.

## Variable Groups Explained
- **Application (`NODE_ENV`, `API_PORT`, `WEB_URL`)**: Controls runtime mode, API listening port (`4000`), and CORS origin for the Next.js frontend (`3000`).
- **Authentication (`JWT_ACCESS_*`, `JWT_REFRESH_*`)**: Separate signing secrets and TTLs for short-lived access tokens (`15m`) and longer-lived refresh tokens (`7d`). In production, both must be strong, randomly generated secrets.
- **Database (`DATABASE_URL`)**: Points Prisma ORM at the local SQLite database file (`file:./dev.db`, resolved relative to `packages/db/prisma/schema.prisma`).
- **Local Artifact Storage (`ARTIFACTS_DIR`)**: Directory path for storing job input/output/log files locally on disk.
- **Worker Heartbeats (`WORKER_HEARTBEAT_INTERVAL_SEC`, `WORKER_OFFLINE_THRESHOLD_SEC`)**: Agents check in every `15s`; if the server sees no heartbeat for `45s` (3 missed intervals), the reaper marks the worker `OFFLINE` so it stops receiving new jobs.
