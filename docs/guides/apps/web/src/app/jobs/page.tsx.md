# `apps/web/src/app/jobs/page.tsx` Guide

**File:** [`apps/web/src/app/jobs/page.tsx`](../../../../../../apps/web/src/app/jobs/page.tsx)

## Purpose
The **Consumer Dashboard** (`/jobs`) for wallet management, **Disk Slice Leases**, and **Submitted Jobs**:
- Displays available balance, escrow-held funds, and wallet top-up form.
- **Disk Slice Leases Table**: Shows lease status (`PROVISIONING`, `ACTIVE`, `RELEASING`, `TERMINATED`), live `usedBytes / quotaBytes`, copyable WireGuard SFTP command (`sftp -P <port> <user>@<wgTunnelIp>`), held/charged amounts, and a `Terminate` action.
- **Submitted Jobs & Ledger Transactions**: Inspects job exit codes, execution logs, downloadable artifacts, and double-entry wallet transactions.

## Further Learning (Docs & Video)
- **OpenSSH `sftp` Client Usage**: https://man7.org/linux/man-pages/man1/sftp.1.html
- **Next.js Client State & Blob Downloads**: https://developer.mozilla.org/en-US/docs/Web/API/URL/createObjectURL_static
