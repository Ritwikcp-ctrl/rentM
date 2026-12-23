# `packages/shared-types/src/index.ts` Guide

**File:** [`packages/shared-types/src/index.ts`](../../../../../packages/shared-types/src/index.ts)

## Purpose
Defines canonical API response envelopes (`ApiSuccessBody`, `ApiErrorBody`), `ErrorCode` values, and JSON-safe DTOs shared between `@compute/api`, `@compute/agent`, and `@compute/web`.

## Key Types Added for Disk Slices
- **`WorkerSummaryDto` WireGuard fields**: `wgPublicKey`, `wgTunnelIp`, and `wgLastHandshakeAt` (ISO string or `null`).
- **`DiskSliceStatusName`**: `'PROVISIONING' | 'ACTIVE' | 'RELEASING' | 'TERMINATED' | 'FAILED'`.
- **`DiskOfferDto`**: Marketplace disk offer shape (`diskGbAllocated`, `pricePerHourCents`, `minDurationSec`, `maxDurationSec`, `status`).
- **`DiskSliceLeaseDto`**: Consumer lease state, `quotaBytes`/`usedBytes` (serialized as decimal strings because `JSON.stringify` cannot serialize native `BigInt`), SFTP endpoint fields (`sftpHost`, `sftpPort`, `sftpUsername`, `sftpRemotePath`), and billing settlement totals.
- **`PendingDiskSliceCommandDto`**: Outbound command payload polled by `@compute/agent` (`action: 'PROVISION' | 'RELEASE'`, `sizeGb`, `quotaBytes`, `consumerPublicKey`, `wgTunnelIp`).

## Further Learning (Docs & Video)
- **TypeScript Handbook — Modules & Declaration Files**: https://www.typescriptlang.org/docs/handbook/2/modules.html
- **MDN — `BigInt` & JSON Serialization Caveats**: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/BigInt#use_within_json
- **Video Search — TypeScript Monorepo Shared Types**: https://www.youtube.com/results?search_query=typescript+monorepo+npm+workspaces+shared+types
