# `agent/src/hardware.ts` Guide

**File:** [`agent/src/hardware.ts`](../../../../agent/src/hardware.ts)

## Purpose
Collects host CPU, RAM, disk, and runtime capabilities (`probeGvisorRuntime`, `collectHardwareSpec`, `collectHostMetadata`) sent on worker enrollment and periodic heartbeats. Reports `supportsGvisor` and `runtimeVersion` (`runsc` when installed) so the control plane knows which workers can execute gVisor-isolated batch jobs.

## Further Learning (Docs & Video)
- **Node.js `os` & `fs.statfsSync` APIs**: https://nodejs.org/api/os.html
- **gVisor `runsc` CLI Reference**: https://gvisor.dev/docs/user_guide/runsc/
