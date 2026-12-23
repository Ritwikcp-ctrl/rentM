# `scripts/verify-disk-slice-host.sh` Guide

**File:** [`scripts/verify-disk-slice-host.sh`](../../../scripts/verify-disk-slice-host.sh)

## Purpose
Provides a standalone end-to-end host verification script that exercises all kernel-level requirements from `agents.md` on a root-capable Linux machine (with loop devices and optional WireGuard `WG_TUNNEL_IP`):
1. Allocates a 10 GB sparse loopback image (`fallocate -l 10G`) and formats it as `ext4` (`mkfs.ext4 -F -m 0`).
2. Mounts the loopback device (`mount -o loop,nodev,nosuid,noexec`) with `0700` ownership on `data/` restricted to the slice user.
3. Launches an isolated key-only OpenSSH `sshd` (`ChrootDirectory` + `internal-sftp`) bound to `WG_TUNNEL_IP` (or `127.0.0.1`).
4. Uploads and downloads a 1 GB file via `sftp` and compares byte-for-byte with `cmp -s`.
5. Verifies hard quota enforcement by attempting to upload a file exceeding the 10 GB ext4 filesystem (expecting failure).
6. Confirms consumer-only permissions (`mode 700`) and cleans up mount/sshd on exit via `trap cleanup EXIT`.

## How to Run on a Privileged Linux Host
```bash
sudo WG_TUNNEL_IP=10.42.0.15 bash scripts/verify-disk-slice-host.sh
```

## Further Learning (Docs & Video)
- **Bash `trap` & Safe Scripting (`set -euo pipefail`)**: https://www.gnu.org/software/bash/manual/html_node/Bourne-Shell-Builtins.html
- **Linux `fallocate(1)` & `truncate(1)`**: https://man7.org/linux/man-pages/man1/fallocate.1.html
- **OpenSSH `sftp(1)` Batch Mode**: https://man7.org/linux/man-pages/man1/sftp.1.html
- **Video Search — Bash Error Handling & `trap` Cleanup**: https://www.youtube.com/results?search_query=bash+set+euo+pipefail+trap+cleanup
