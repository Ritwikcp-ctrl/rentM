# `agent/src/hardware.ts` Guide

**File:** [`agent/src/hardware.ts`](../../../../agent/src/hardware.ts)

## Purpose
Probes local CPU cores/threads, RAM, disk capacity (`statfsSync`), NVIDIA GPUs via `nvidia-smi` (`probeNvidiaGpus` / `parseNvidiaSmiOutput`), and OS/arch metadata, validating payloads with `hardwareSpecInputSchema`.
