# `apps/web/src/app/page.tsx` Guide

**File:** [`apps/web/src/app/page.tsx`](../../../../../../apps/web/src/app/page.tsx)

## Purpose
The main **rentM Marketplace** landing page. Displays:
1. **Unified Filters**: `Min Disk (GB)`, `Min CPU Cores`, `Min RAM (GB)`, and `Max Price ($/hr)` (GPU controls are intentionally omitted per `agents.md` Tier 1 scope).
2. **Disk Slice Storage Offers**: Lists active `ext4` loopback slices with `Rent Disk Slice` modal where consumers specify size (GB), duration (hours), max escrow budget, and their OpenSSH public key (`ssh-ed25519 ...`) for consumer-only SFTP access.
3. **CPU / RAM Batch Compute Offers**: Lists active compute nodes with a `Deploy Job` modal for submitting container commands + optional input files.

## Further Learning (Docs & Video)
- **Next.js App Router Pages & Client Components (`'use client'`)**: https://nextjs.org/docs/app/getting-started/layouts-and-pages
- **Tailwind CSS Documentation**: https://tailwindcss.com/docs
- **Video Search — Next.js 15 App Router Full Walkthrough**: https://www.youtube.com/results?search_query=nextjs+15+app+router+tutorial
