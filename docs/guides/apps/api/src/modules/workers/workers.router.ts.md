# `apps/api/src/modules/workers/workers.router.ts` Guide

**File:** [`apps/api/src/modules/workers/workers.router.ts`](../../../../../../../apps/api/src/modules/workers/workers.router.ts)

## Purpose
Manages provider worker registration, one-time token enrollment (`POST /enroll`), and periodic authenticated heartbeats (`POST /heartbeat`).

## WireGuard & Inventory Updates
- `POST /api/v1/workers/heartbeat` accepts optional `wgPublicKey` and `wgTunnelIp` from the provider agent and records `wgLastHandshakeAt`.
- `toWorkerSummaryDto` surfaces `wgPublicKey`, `wgTunnelIp`, and `wgLastHandshakeAt` to the Provider Console and scheduler so disk slices bind to the provider's WireGuard tunnel IP without exposing public ports.

## Further Learning (Docs & Video)
- **WireGuard Key Exchange & Tunnel Basics**: https://www.wireguard.com/quickstart/
- **Node.js `crypto` (SHA-256 & Timing-Safe Comparisons)**: https://nodejs.org/api/crypto.html
- **Video Search — How WireGuard Works**: https://www.youtube.com/results?search_query=how+wireguard+vpn+works+explained
