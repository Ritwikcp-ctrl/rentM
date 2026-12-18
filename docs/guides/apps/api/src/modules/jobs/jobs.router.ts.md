# `apps/api/src/modules/jobs/jobs.router.ts` Guide

**File:** [`apps/api/src/modules/jobs/jobs.router.ts`](../../../../../../../apps/api/src/modules/jobs/jobs.router.ts)

## Purpose
Implements `/api/v1/jobs` endpoints for consumer job submission with atomic wallet escrow holds (`POST /`), listing/detail (`GET /`, `GET /:id`), queued job cancellation with full escrow refund (`POST /:id/cancel`), consumer/worker input & output artifact upload/download, worker job claiming with monotonic `fencingToken` (`POST /claim`), and fenced completion with double-entry settlement + automatic `output.log` artifact creation (`POST /:id/complete`).
