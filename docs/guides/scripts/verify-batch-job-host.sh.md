# `scripts/verify-batch-job-host.sh` Guide

**File:** [`scripts/verify-batch-job-host.sh`](../../../scripts/verify-batch-job-host.sh)

## Purpose
Host verification script for the CPU/RAM batch job flow on a Linux machine running Docker with gVisor (`runsc`):
1. Confirms `runsc` is installed and registered in `docker info`.
2. Verifies `gVisor` is actually the runtime (`dmesg` inside `--runtime=runsc`).
3. Verifies cgroup limits (`--memory=128m --cpus=1 --pids-limit=32`).
4. Confirms deny-by-default egress (`--network=none`) blocks outbound requests (`wget https://example.com` fails).
5. Confirms two isolated `--runtime=runsc` runs produce identical SHA-256 digests.

## Further Learning (Docs & Video)
- **gVisor Docker Guide**: https://gvisor.dev/docs/user_guide/quick_start/docker/
- **Docker Networking (`--network=none`)**: https://docs.docker.com/engine/network/drivers/none/
