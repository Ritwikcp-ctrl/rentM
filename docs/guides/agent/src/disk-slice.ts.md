# `agent/src/disk-slice.ts` Guide

**File:** [`agent/src/disk-slice.ts`](../../../agent/src/disk-slice.ts)

## Purpose
Implements the provider-side **disk-slice provisioning engine** (`DiskSliceManager` and `LinuxDiskSliceDriver`) plus WireGuard tunnel inspection (`probeWireGuardInterface`). When a consumer rents a disk slice, this module turns a raw region of the provider's disk into an isolated, quota-enforced `ext4` filesystem exposed exclusively over SFTP on the provider's WireGuard tunnel IP.

## Step-by-Step Technical Breakdown
1. **Virtual Disk Allocation (`fallocate -l <sizeGb>G disk.img`)**:
   - `fallocate` reserves disk extents in the filesystem metadata almost instantaneously (O(1) compared to writing zeroes with `dd`), creating a fixed-capacity backing image file.
2. **Filesystem Formatting (`mkfs.ext4 -F -m 0 disk.img`)**:
   - Formats the image file with an `ext4` superblock, inode tables, and journal.
   - Passing `-m 0` sets reserved root blocks to 0% so the consumer gets 100% of the advertised quota (instead of losing 5% to root-only reserve).
3. **Loopback Mounting & Hard Quota (`mount -o loop,nodev,nosuid,noexec`)**:
   - Linux's loop block driver (`loop(4)`) exposes the regular file `disk.img` as a virtual block device (`/dev/loopX`), mounted onto `mnt/`.
   - Security mount flags: `nodev` (no device files), `nosuid` (ignore setuid bits), and `noexec` (cannot execute binaries from the storage slice).
   - **Quota Enforcement**: Because the backing file is fixed at `<sizeGb>G`, the kernel `ext4` driver physically prevents writing beyond `quotaBytes` and returns `ENOSPC` (No space left on device).
4. **Consumer-Only Isolation & SFTP (`sshd` + `ssh-keygen`)**:
   - Creates `mnt/data` with mode `0700` (owner read/write/execute only).
   - Generates an ephemeral Ed25519 host key and an `authorized_keys` file containing **only** the consumer's SSH public key prefixed with `restrict` (which disables port/agent/X11 forwarding and PTY allocation).
   - Launches an isolated OpenSSH `sshd` process bound **only** to `wgTunnelIp` (the WireGuard interface IP—never `0.0.0.0`) using `PasswordAuthentication no` and `internal-sftp` + `ChrootDirectory` when running as root (or `sftp-server -d <dataPath>` when running unprivileged in dev/tests).
5. **WireGuard Outbound Tunnel Probing (`probeWireGuardInterface`)**:
   - Runs `wg show <iface> public-key` and `ip -o -4 addr show dev <iface>` so the agent reports its WireGuard identity and tunnel IP in heartbeats without opening any inbound public ports on the provider machine.
6. **Teardown (`releaseSlice`)**:
   - Cleanly stops the slice's `sshd` process (`SIGTERM` -> `SIGKILL`), runs `umount`, and deletes `disk.img` and its temporary SSH configuration.

## Further Learning (Docs & Video Walkthroughs)
- **WireGuard Official Quick Start & Visual Walkthrough**: https://www.wireguard.com/quickstart/
- **`fallocate(1)` Linux Manual**: https://man7.org/linux/man-pages/man1/fallocate.1.html
- **`mkfs.ext4(8)` / `mke2fs(8)` Linux Manual**: https://man7.org/linux/man-pages/man8/mke2fs.8.html
- **`mount(8)` & Loop Devices (`loop(4)`)**: https://man7.org/linux/man-pages/man8/mount.8.html and https://man7.org/linux/man-pages/man4/loop.4.html
- **OpenSSH `sshd_config(5)` (`ChrootDirectory`, `internal-sftp`, `AuthorizedKeysFile`)**: https://man7.org/linux/man-pages/man5/sshd_config.5.html
- **Node.js `child_process` (`execFileSync` / `spawn`) Docs**: https://nodejs.org/api/child_process.html
- **Video Search — Linux Loopback Devices & `fallocate`**: https://www.youtube.com/results?search_query=linux+fallocate+mkfs.ext4+loopback+mount
- **Video Search — OpenSSH Chroot SFTP Setup**: https://www.youtube.com/results?search_query=openssh+internal-sftp+chrootdirectory+tutorial
