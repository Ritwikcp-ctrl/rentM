# `agent/test/agent.test.ts` Guide

**File:** [`agent/test/agent.test.ts`](../../../../agent/test/agent.test.ts)

## Purpose
Node built-in test suite (`node --test`) verifying `@compute/agent`:
1. Hardware capability probing (`collectHardwareSpec`) and `nvidia-smi` parsing.
2. Device credential storage with strict `0600` file permissions.
3. Allowlisted command execution (`executeJobCommand`) and blocking of disallowed binaries (`bash`).
4. Full mocked worker job claim/execute/complete lifecycle.
5. **Real OS Disk-Slice Verification**:
   - Runs real `fallocate -l 4M` and `/usr/sbin/mkfs.ext4 -F -m 0` on a sparse image.
   - Starts a real isolated OpenSSH `sshd` SFTP server bound to `127.0.0.1` with consumer-only public-key authentication and `0700` data directory permissions.
   - Runs real `sftp` upload (`put`) and download (`get`), verifies byte-for-byte integrity, and asserts that an unauthorized SSH key is rejected.
6. `WorkerAgent.syncDiskSlicesOnce()` end-to-end `PROVISION` and `RELEASE` state reporting.

## Further Learning (Docs & Video)
- **Node.js Built-in Test Runner (`node:test`)**: https://nodejs.org/api/test.html
- **Node.js `assert/strict` Docs**: https://nodejs.org/api/assert.html
- **Video Search — Node.js Native Test Runner Tutorial**: https://www.youtube.com/results?search_query=nodejs+built+in+test+runner+tutorial
