# `packages/shared-types/src/index.ts` Guide

**File:** [`packages/shared-types/src/index.ts`](../../../../../packages/shared-types/src/index.ts)

## Purpose
Defines canonical API response envelopes (`ApiSuccessBody`, `ApiErrorBody`), `ErrorCode` values, and JSON-safe DTOs (`AuthUserDto`, `WorkerSummaryDto`, `ResourceOfferDto`, `WalletSummaryDto`, `JobDto`). Note that `BigInt` monetary cents are serialized as strings in DTOs because `JSON.stringify` does not natively support `BigInt`.
