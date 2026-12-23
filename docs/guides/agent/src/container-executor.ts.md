# `agent/src/container-executor.ts` Guide

**File:** [`agent/src/container-executor.ts`](../../../agent/src/container-executor.ts)

## Purpose
Executes CPU/RAM batch jobs (`OCI image + argv + resource spec + timeout + artifact URIs`) inside **gVisor (`runsc`)** containers with **cgroup v2** limits, **deny-by-default egress**, and **deterministic output SHA-256 hashing** for 2-provider verification.

## Technologies & How They Work
1. **gVisor (`runsc`) Sandboxing (`DockerGvisorRunner`, `buildDockerRunscArgs`)**:
   - Standard containers (`runc`) share the host Linux kernel directly; gVisor (`runsc`) intercepts syscalls in a memory-safe user-space kernel written in Go.
   - `executeBatchContainerJob` calls `runner.checkGvisorAvailable()` and **refuses to run** if `runsc` is missing (never silently falling back to `runc`).
   - Passes `--runtime=runsc`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, and read-only input mount (`/workspace/in:ro`).
2. **cgroup v2 Resource Control (`buildCgroupV2Limits`, `applyCgroupV2ControlFiles`)**:
   - `memory.max` (`ramMbLimit * 1024 * 1024`) and `memory.swap.max = 0`: hard RAM cap with swap disabled so OOM triggers cleanly instead of thrashing the provider host.
   - `cpu.max` (`<cpuCores * 100000> 100000`): CFS bandwidth quota over a 100 ms period.
   - `pids.max`: stops fork-bombs (`pidsLimit`, default `64`).
   - `io.max`: optional read/write bytes-per-second throttle (`<major>:<minor> rbps=... wbps=...`).
3. **Egress Policy (`buildEgressPolicyPlan`, `isEgressHostPermitted`)**:
   - **Deny by default**: `OFFLINE_BATCH` and `DETERMINISTIC_COMPUTE` use `--network=none` and `-P OUTPUT DROP`, blocking all external traffic.
   - `ARTIFACT_PIPELINE` supports an explicit non-wildcard host allowlist (`iptables` `OUTPUT DROP` + per-host `ACCEPT`).
4. **Deterministic Result Integrity (`computeDeterministicOutputSha256`)**:
   - Computes a canonical SHA-256 digest over sorted output files and stdout/stderr so the control plane can compare two independent provider runs.

## Further Learning (Docs & Video)
- **gVisor Official Documentation & Architecture**: https://gvisor.dev/docs/
- **Docker with gVisor (`runsc`) Quickstart**: https://gvisor.dev/docs/user_guide/quick_start/docker/
- **Linux Kernel cgroup v2 Documentation**: https://docs.kernel.org/admin-guide/cgroup-v2.html
- **Docker Resource Constraints (`--memory`, `--cpus`, `--pids-limit`)**: https://docs.docker.com/engine/containers/resource_constraints/
- **Video Search — How gVisor Sandboxes Containers**: https://www.youtube.com/results?search_query=gvisor+runsc+container+security+explained
- **Video Search — Linux cgroups v2 Deep Dive**: https://www.youtube.com/results?search_query=linux+cgroups+v2+memory.max+cpu.max+tutorial
