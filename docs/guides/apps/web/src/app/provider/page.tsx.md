# `apps/web/src/app/provider/page.tsx` Guide

**File:** [`apps/web/src/app/provider/page.tsx`](../../../../../../apps/web/src/app/provider/page.tsx)

## Purpose
The **Provider Console** (`/provider`), enabling providers to:
1. Register worker nodes and obtain one-time enrollment commands for `@compute/agent`.
2. Publish **Disk Slice Offers** (`diskGbAllocated`, `pricePerHourCents`) backed by an enrolled worker's free disk space.
3. Publish **CPU/RAM Compute Offers** (with GPU fields omitted per `agents.md` scope).
4. Monitor worker status, WireGuard tunnel IP (`wgTunnelIp`), reported hardware capacity, and pause/activate/archive offers.

## Further Learning (Docs & Video)
- **React `useCallback` & `useEffect` Hooks**: https://react.dev/reference/react/useCallback
- **WireGuard Tunnel Networking Concepts**: https://www.wireguard.com/
