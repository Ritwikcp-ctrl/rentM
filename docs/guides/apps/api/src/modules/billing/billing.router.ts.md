# `apps/api/src/modules/billing/billing.router.ts` Guide

**File:** [`apps/api/src/modules/billing/billing.router.ts`](../../../../../../../apps/api/src/modules/billing/billing.router.ts)

## Purpose
Implements `/api/v1/wallet` endpoints (`GET /`, `POST /deposit`, `GET /transactions`) with idempotency-key replay protection and balanced double-entry `LedgerEntry` postings.
