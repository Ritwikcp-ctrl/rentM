# `packages/validation/src/index.ts` Guide

**File:** [`packages/validation/src/index.ts`](../../../../../packages/validation/src/index.ts)

## Purpose
Houses all Zod runtime validation schemas and inferred TypeScript input types across the monorepo, guaranteeing that untrusted HTTP payloads are strictly validated before hitting Prisma or OS commands.

## Disk-Slice & WireGuard Validation Rules
- **`heartbeatSchema`**: Accepts optional `wgPublicKey` (32–128 chars) and `wgTunnelIp` alongside hardware capabilities.
- **`createDiskOfferSchema` & `updateDiskOfferSchema`**: Validates `diskGbAllocated` (1–100,000 GB), `pricePerHourCents`, duration bounds, and offer status transitions.
- **`createDiskLeaseSchema`**:
  - Validates `consumerPublicKey` against `SSH_PUBLIC_KEY_REGEX` (`ssh-ed25519`, `ssh-rsa`, or `ecdsa-sha2-*`) to prevent command/config injection when the provider agent writes `authorized_keys`.
  - Requires `idempotencyKey` (8–128 chars) for safe escrow holds.
- **`reportDiskProvisionedSchema`, `reportDiskUsageSchema`, `reportDiskReleasedSchema`**: Uses `z.coerce.bigint()` for byte counters (`quotaBytes`, `usedBytes`) sent as strings over JSON.

## Further Learning (Docs & Video)
- **Zod Official Documentation**: https://zod.dev/
- **OpenSSH Public Key Format (`sshd(8)` Authorized_Keys)**: https://man7.org/linux/man-pages/man8/sshd.8.html#AUTHORIZED_KEYS_FILE_FORMAT
- **Video Search — Zod Schema Validation in TypeScript**: https://www.youtube.com/results?search_query=zod+validation+typescript+tutorial
