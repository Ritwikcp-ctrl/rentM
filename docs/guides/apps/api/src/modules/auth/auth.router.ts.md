# `apps/api/src/modules/auth/auth.router.ts` Guide

**File:** [`apps/api/src/modules/auth/auth.router.ts`](../../../../../../../apps/api/src/modules/auth/auth.router.ts)

## Purpose
Implements `/api/v1/auth` endpoints (`POST /register`, `POST /login`, `POST /refresh`, `GET /me`), creating the user's `Wallet` and role profile (`ProviderProfile` or `ConsumerProfile`) atomically on signup.
