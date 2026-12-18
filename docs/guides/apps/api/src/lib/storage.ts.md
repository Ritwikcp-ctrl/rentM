# `apps/api/src/lib/storage.ts` Guide

**File:** [`apps/api/src/lib/storage.ts`](../../../../../../apps/api/src/lib/storage.ts)

## Purpose
Provides safe local-disk artifact storage (`saveArtifactBytes`, `readArtifactBytes`) under `ARTIFACTS_DIR`, preventing path traversal outside the storage root and computing SHA-256 digests.
