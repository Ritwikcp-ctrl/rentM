import { execFileSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import os from 'node:os';
import type { z } from 'zod';
import { hardwareSpecInputSchema } from '@compute/validation';

export type HardwareCapabilities = z.infer<typeof hardwareSpecInputSchema>;

export interface HostMetadata {
  hostname: string;
  os: string;
  arch: string;
}

export interface GpuProbeResult {
  gpuCount: number;
  gpuModel?: string;
  gpuVramMb?: number;
  supportsNvidiaRuntime: boolean;
}

/**
 * Parse CSV output from `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`.
 */
export function parseNvidiaSmiOutput(raw: string): GpuProbeResult {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    return { gpuCount: 0, supportsNvidiaRuntime: false };
  }

  const firstParts = lines[0]?.split(',').map((p) => p.trim()) ?? [];
  const gpuModel = firstParts[0] && firstParts[0].length > 0 ? firstParts[0] : undefined;
  const parsedVram = firstParts[1] ? Number.parseInt(firstParts[1], 10) : Number.NaN;
  const gpuVramMb = Number.isFinite(parsedVram) && parsedVram > 0 ? parsedVram : undefined;

  return {
    gpuCount: lines.length,
    supportsNvidiaRuntime: true,
    ...(gpuModel !== undefined ? { gpuModel } : {}),
    ...(gpuVramMb !== undefined ? { gpuVramMb } : {}),
  };
}

/**
 * Probe NVIDIA GPUs via `nvidia-smi` if installed; otherwise report 0 GPUs.
 */
export function probeNvidiaGpus(): GpuProbeResult {
  try {
    const out = execFileSync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 1500, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return parseNvidiaSmiOutput(out);
  } catch {
    return { gpuCount: 0, supportsNvidiaRuntime: false };
  }
}

/**
 * Collect host OS/architecture metadata for worker enrollment.
 */
export function collectHostMetadata(): HostMetadata {
  return {
    hostname: os.hostname() || 'unknown-host',
    os: os.platform(),
    arch: os.arch(),
  };
}

export function probeGvisorRuntime(): { supportsGvisor: boolean; version?: string } {
  try {
    const out = execFileSync('runsc', ['--version'], {
      timeout: 1500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return {
      supportsGvisor: true,
      ...(out.length > 0 ? { version: out.split(/\r?\n/)[0] } : {}),
    };
  } catch {
    return { supportsGvisor: false };
  }
}

/**
 * Probe local CPU, RAM, disk, and GPU availability for periodic heartbeat inventory updates.
 */
export function collectHardwareSpec(diskPath = '/'): HardwareCapabilities {
  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model.trim() || 'Generic CPU';
  const cpuThreads = Math.max(1, cpus.length);
  const cpuCores = Math.max(1, Math.floor(cpuThreads / 2) || cpuThreads);

  const ramTotalMb = Math.max(256, Math.floor(os.totalmem() / (1024 * 1024)));
  const ramAvailableMb = Math.max(0, Math.floor(os.freemem() / (1024 * 1024)));

  let diskTotalGb = 20;
  let diskAvailableGb = 10;
  try {
    const fsStats = statfsSync(diskPath);
    const totalBytes = Number(fsStats.blocks) * Number(fsStats.bsize);
    const availBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
    diskTotalGb = Math.max(1, Math.floor(totalBytes / 1024 ** 3));
    diskAvailableGb = Math.max(0, Math.floor(availBytes / 1024 ** 3));
  } catch {
    // Fallback to safe defaults if statfs is unavailable
  }

  const gpu = probeNvidiaGpus();
  const gvisor = probeGvisorRuntime();

  return hardwareSpecInputSchema.parse({
    cpuModel,
    cpuCores,
    cpuThreads,
    ramTotalMb,
    ramAvailableMb,
    diskTotalGb,
    diskAvailableGb,
    gpuCount: gpu.gpuCount,
    ...(gpu.gpuModel !== undefined ? { gpuModel: gpu.gpuModel } : {}),
    ...(gpu.gpuVramMb !== undefined ? { gpuVramMb: gpu.gpuVramMb } : {}),
    runtimeVersion: gvisor.supportsGvisor
      ? gvisor.version ?? 'runsc'
      : `node-${process.version}`,
    supportsGvisor: gvisor.supportsGvisor,
    supportsNvidiaRuntime: gpu.supportsNvidiaRuntime,
  });
}
