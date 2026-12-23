# `agent/src/index.ts` Guide

**File:** [`agent/src/index.ts`](../../../../agent/src/index.ts)

## Purpose
Library entry point and CLI runner for `@compute/agent`. Re-exports `WorkerAgent`, `DiskSliceManager`, `LinuxDiskSliceDriver`, `probeWireGuardInterface`, `loadAgentConfig`, `executeJobCommand`, and hardware probes.

In `--once` mode, runs one heartbeat, one `syncDiskSlicesOnce()` pass, and one `pollAndExecuteOnce()` pass. In daemon mode, starts background loops and awaits `agent.stop()` on `SIGINT`/`SIGTERM` so active SFTP servers and loopback mounts clean up before exit.

## Further Learning (Docs & Video)
- **Node.js Signal Events (`SIGINT`, `SIGTERM`)**: https://nodejs.org/api/process.html#signal-events
- **Video Search — TypeScript CLI & Daemon Packaging**: https://www.youtube.com/results?search_query=typescript+cli+package+exports+nodejs
