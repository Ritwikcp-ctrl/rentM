# `agent/src/api.ts` Guide

**File:** [`agent/src/api.ts`](../../../../agent/src/api.ts)

## Purpose
Typed HTTP client used by `@compute/agent` to dial outbound to the control plane using `x-device-id` and `x-device-secret` headers (requiring zero inbound ports on the provider).

## Disk-Slice & WireGuard Methods
- `sendHeartbeat(..., wireguard)`: Includes `wgPublicKey` and `wgTunnelIp`.
- `fetchPendingDiskSlices`: Fetches `PROVISION` / `RELEASE` commands from `GET /api/v1/disk/leases/worker/pending`.
- `reportDiskSliceProvisioned`: Reports SFTP host/port/user/path and filesystem quota bytes.
- `reportDiskSliceUsage`: Reports `usedBytes` and `quotaBytes`.
- `reportDiskSliceReleased`: Reports teardown completion for escrow settlement.

## Further Learning (Docs & Video)
- **MDN Fetch API Guide**: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch
- **Video Search — Node.js Native Fetch & TypeScript REST Clients**: https://www.youtube.com/results?search_query=nodejs+native+fetch+typescript
