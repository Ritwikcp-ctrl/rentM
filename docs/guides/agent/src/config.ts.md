# `agent/src/config.ts` Guide

**File:** [`agent/src/config.ts`](../../../../agent/src/config.ts)

## Purpose
Parses CLI flags (`--token`, `--api-url`, `--credentials`) and environment variables into a typed `AgentConfig`.

## Disk-Slice & WireGuard Settings
- `diskSlicesDir` (`AGENT_DISK_SLICES_DIR`, default `/tmp/compute-agent-slices`): Directory holding loopback `.img` files, mount points, and per-slice SSH configs.
- `wgInterface` (`WG_INTERFACE`, default `wg0`), `wgTunnelIp` (`WG_TUNNEL_IP`), `wgPublicKey` (`WG_PUBLIC_KEY`): WireGuard outbound tunnel identity.
- `sftpBindHost` (`SFTP_BIND_HOST`, defaults to `wgTunnelIp` or `127.0.0.1`) & `sftpPortBase` (`SFTP_PORT_BASE`, default `22200`): Bind address and base port for isolated per-slice SFTP servers.

## Further Learning (Docs & Video)
- **Node.js `process.env` & `process.argv` Docs**: https://nodejs.org/api/process.html
- **WireGuard `wg(8)` Configuration**: https://man7.org/linux/man-pages/man8/wg.8.html
