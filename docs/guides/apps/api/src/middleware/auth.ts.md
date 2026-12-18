# `apps/api/src/middleware/auth.ts` Guide

**File:** [`apps/api/src/middleware/auth.ts`](../../../../../../apps/api/src/middleware/auth.ts)

## Purpose
Implements Express authentication middleware:
- **`requireAuth`**: Verifies Bearer JWT access tokens and attaches `req.authUser`.
- **`requireDeviceAuth`**: Authenticates worker agents via `x-device-id` and `x-device-secret` headers against hashed credentials in `DeviceCredential`.
