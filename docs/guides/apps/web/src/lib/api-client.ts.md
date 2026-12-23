# `apps/web/src/lib/api-client.ts` Guide

**File:** [`apps/web/src/lib/api-client.ts`](../../../../../../apps/web/src/lib/api-client.ts)

## Purpose
Typed browser/server REST client for `@compute/api`. Wraps `fetch` with Bearer JWT headers, structured `ApiClientError` handling, and query-string builders.

## Disk-Slice Client Functions
- `listDiskOffers(filters)`: Queries `/api/v1/disk/offers` with `minDiskGb` and `maxPricePerHourCents`.
- `listMyDiskOffers(token)`, `createDiskOffer(token, input)`, `updateDiskOffer(token, offerId, input)`: Provider disk-offer management.
- `rentDiskSlice(token, input)`: Submits `POST /api/v1/disk/leases` with the consumer's SSH public key and escrow budget.
- `listDiskLeases(token)` & `terminateDiskSlice(token, leaseId)`: Consumer disk-lease dashboard & teardown trigger.

## Further Learning (Docs & Video)
- **Next.js Data Fetching & Client Components**: https://nextjs.org/docs/app/building-your-application/data-fetching
- **MDN `URLSearchParams` Reference**: https://developer.mozilla.org/en-US/docs/Web/API/URLSearchParams
