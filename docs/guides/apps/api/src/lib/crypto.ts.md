# `apps/api/src/lib/crypto.ts` Guide

**File:** [`apps/api/src/lib/crypto.ts`](../../../../../../apps/api/src/lib/crypto.ts)

## Purpose
Centralizes password hashing (`crypto.scrypt` with random salts and constant-time comparison), SHA-256 token digests for worker credentials, random token generation, and JWT signing/verification.
