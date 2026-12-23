# `apps/api/src/app.ts` Guide

**File:** [`apps/api/src/app.ts`](../../../../apps/api/src/app.ts)

## Purpose
Constructs and configures the `@compute/api` Express 5 application:
- Security headers (`helmet`) and CORS (`config.webUrl`).
- JSON body parsing (`8mb` limit).
- `GET /health` database connectivity check (`SELECT 1`).
- Domain routers mounted under `/api/v1/auth`, `/api/v1/workers`, `/api/v1/offers`, `/api/v1/wallet`, `/api/v1/jobs`, and `/api/v1/disk` (`createDiskSlicesRouter`).
- Terminal structured error handler (`errorMiddleware`).

## Further Learning (Docs & Video)
- **Express 5 API Reference**: https://expressjs.com/en/5x/api.html
- **Helmet Security Middleware**: https://helmetjs.github.io/
- **Video Search — Express TypeScript Modular Architecture**: https://www.youtube.com/results?search_query=express+typescript+modular+architecture
