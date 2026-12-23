import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface WireGuardInfo {
  wgPublicKey?: string;
  wgTunnelIp?: string;
}

export interface ProvisionedDiskSlice {
  leaseId: string;
  sizeGb: number;
  quotaBytes: bigint;
  usedBytes: bigint;
  loopbackPath: string;
  mountPath: string;
  dataPath: string;
  sftpHost: string;
  sftpPort: number;
  sftpUsername: string;
  sftpRemotePath: string;
}

export interface DiskSliceSystemDriver {
  allocateAndFormatExt4(loopbackPath: string, sizeGb: number): Promise<void>;
  mountLoopback(loopbackPath: string, mountPath: string): Promise<void>;
  unmountLoopback(mountPath: string): Promise<void>;
  measureFilesystem(targetPath: string, fallbackQuotaBytes: bigint): Promise<{
    quotaBytes: bigint;
    usedBytes: bigint;
  }>;
  startSftpServer(params: {
    leaseId: string;
    sliceDir: string;
    dataPath: string;
    bindHost: string;
    port: number;
    username: string;
    consumerPublicKey: string;
  }): Promise<ChildProcess>;
  stopSftpServer(proc: ChildProcess | undefined): Promise<void>;
}

function runSystemCommand(bin: string, args: string[]): void {
  execFileSync(bin, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
}

async function allocateFreeTcpPort(bindHost: string, preferredPort: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on('error', reject);
      fallback.listen(0, bindHost, () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : preferredPort;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, bindHost, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : preferredPort;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Probe local WireGuard interface public key and tunnel IP when `wg` is configured.
 */
export function probeWireGuardInterface(
  iface: string,
  fallbackPublicKey?: string,
  fallbackTunnelIp?: string,
): WireGuardInfo {
  let wgPublicKey = fallbackPublicKey;
  let wgTunnelIp = fallbackTunnelIp;

  try {
    const out = execFileSync('wg', ['show', iface, 'public-key'], {
      timeout: 1500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (out.length > 0) {
      wgPublicKey = out;
    }
  } catch {
    // wg CLI not available or interface not created yet
  }

  try {
    const ipOut = execFileSync('ip', ['-o', '-4', 'addr', 'show', 'dev', iface], {
      timeout: 1500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const match = /\binet\s+(\d+\.\d+\.\d+\.\d+)/.exec(ipOut);
    if (match?.[1]) {
      wgTunnelIp = match[1];
    }
  } catch {
    // ip interface not present yet
  }

  return {
    ...(wgPublicKey ? { wgPublicKey } : {}),
    ...(wgTunnelIp ? { wgTunnelIp } : {}),
  };
}

/**
 * Production Linux system driver for loopback ext4 disk slices and isolated OpenSSH SFTP.
 */
export class LinuxDiskSliceDriver implements DiskSliceSystemDriver {
  public async allocateAndFormatExt4(loopbackPath: string, sizeGb: number): Promise<void> {
    await mkdir(path.dirname(loopbackPath), { recursive: true });
    runSystemCommand('fallocate', ['-l', `${sizeGb}G`, loopbackPath]);
    runSystemCommand('/usr/sbin/mkfs.ext4', ['-F', '-m', '0', loopbackPath]);
  }

  public async mountLoopback(loopbackPath: string, mountPath: string): Promise<void> {
    await mkdir(mountPath, { recursive: true });
    runSystemCommand('mount', ['-o', 'loop,nodev,nosuid,noexec', loopbackPath, mountPath]);
  }

  public async unmountLoopback(mountPath: string): Promise<void> {
    runSystemCommand('umount', [mountPath]);
  }

  public async measureFilesystem(
    targetPath: string,
    fallbackQuotaBytes: bigint,
  ): Promise<{ quotaBytes: bigint; usedBytes: bigint }> {
    try {
      const stats = statfsSync(targetPath);
      const bsize = BigInt(stats.bsize);
      const total = BigInt(stats.blocks) * bsize;
      const avail = BigInt(stats.bavail) * bsize;
      const used = total > avail ? total - avail : 0n;
      return {
        quotaBytes: total > 0n ? total : fallbackQuotaBytes,
        usedBytes: used,
      };
    } catch {
      return { quotaBytes: fallbackQuotaBytes, usedBytes: 0n };
    }
  }

  public async startSftpServer(params: {
    leaseId: string;
    sliceDir: string;
    dataPath: string;
    bindHost: string;
    port: number;
    username: string;
    consumerPublicKey: string;
  }): Promise<ChildProcess> {
    const sshDir = path.join(params.sliceDir, 'ssh');
    await mkdir(sshDir, { recursive: true, mode: 0o700 });

    const hostKeyPath = path.join(sshDir, 'ssh_host_ed25519_key');
    const authKeysPath = path.join(sshDir, 'authorized_keys');
    const pidFilePath = path.join(sshDir, 'sshd.pid');
    const sshdConfigPath = path.join(sshDir, 'sshd_config');

    runSystemCommand('ssh-keygen', ['-t', 'ed25519', '-N', '', '-f', hostKeyPath]);
    await chmod(hostKeyPath, 0o600);

    const keyLine = `restrict ${params.consumerPublicKey.trim()}\n`;
    await writeFile(authKeysPath, keyLine, { mode: 0o600 });
    await chmod(authKeysPath, 0o600);

    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    const sftpServerBin = '/usr/lib/openssh/sftp-server';

    const configLines = [
      `Port ${params.port}`,
      `ListenAddress ${params.bindHost}`,
      `HostKey ${hostKeyPath}`,
      `PidFile ${pidFilePath}`,
      `AuthorizedKeysFile ${authKeysPath}`,
      `AllowUsers ${params.username}`,
      'PubkeyAuthentication yes',
      'PasswordAuthentication no',
      'KbdInteractiveAuthentication no',
      'ChallengeResponseAuthentication no',
      'UsePAM no',
      'StrictModes no',
      'AllowTcpForwarding no',
      'X11Forwarding no',
      'PermitTunnel no',
      'PermitTTY no',
      'PermitRootLogin no',
      `Subsystem sftp ${isRoot ? 'internal-sftp' : `${sftpServerBin} -d ${params.dataPath}`}`,
      ...(isRoot ? [`ChrootDirectory ${path.dirname(params.dataPath)}`, 'ForceCommand internal-sftp'] : [`ForceCommand ${sftpServerBin} -d ${params.dataPath}`]),
    ];

    await writeFile(sshdConfigPath, `${configLines.join('\n')}\n`, { mode: 0o600 });

    const child = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', sshdConfigPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        resolve();
      }, 250);
      child.once('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
      child.once('exit', (code) => {
        if (code !== null && code !== 0) {
          clearTimeout(timeout);
          reject(new Error(`sshd exited immediately with code ${code}`));
        }
      });
    });

    return child;
  }

  public async stopSftpServer(proc: ChildProcess | undefined): Promise<void> {
    if (!proc || proc.killed || proc.exitCode !== null) {
      return;
    }
    proc.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (proc.exitCode === null) {
          proc.kill('SIGKILL');
        }
        resolve();
      }, 1500);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

/**
 * Coordinates loopback ext4 provisioning, quota tracking, consumer-only chmod/key isolation,
 * and SFTP exposure over the provider's WireGuard tunnel IP.
 */
export class DiskSliceManager {
  private readonly slicesDir: string;
  private readonly bindHost: string;
  private readonly portBase: number;
  private readonly driver: DiskSliceSystemDriver;
  private readonly activeSlices = new Map<
    string,
    { info: ProvisionedDiskSlice; sftpProc: ChildProcess }
  >();
  private nextPortOffset = 0;

  constructor(options: {
    slicesDir: string;
    bindHost: string;
    portBase?: number;
    driver?: DiskSliceSystemDriver;
  }) {
    this.slicesDir = options.slicesDir;
    this.bindHost = options.bindHost;
    this.portBase = options.portBase ?? 22200;
    this.driver = options.driver ?? new LinuxDiskSliceDriver();
  }

  public getActiveSlices(): ProvisionedDiskSlice[] {
    return Array.from(this.activeSlices.values()).map((entry) => entry.info);
  }

  public async provisionSlice(params: {
    leaseId: string;
    sizeGb: number;
    quotaBytes: bigint;
    consumerPublicKey: string;
    wgTunnelIp?: string | null;
  }): Promise<ProvisionedDiskSlice> {
    const existing = this.activeSlices.get(params.leaseId);
    if (existing) {
      return existing.info;
    }

    const sliceDir = path.join(this.slicesDir, params.leaseId);
    const loopbackPath = path.join(sliceDir, 'disk.img');
    const mountPath = path.join(sliceDir, 'mnt');
    const dataPath = path.join(mountPath, 'data');

    await mkdir(sliceDir, { recursive: true, mode: 0o700 });
    await this.driver.allocateAndFormatExt4(loopbackPath, params.sizeGb);
    await this.driver.mountLoopback(loopbackPath, mountPath);

    await mkdir(dataPath, { recursive: true, mode: 0o700 });
    await chmod(mountPath, 0o711);
    await chmod(dataPath, 0o700);

    const bindHost = params.wgTunnelIp ?? this.bindHost;
    const preferredPort = this.portBase + this.nextPortOffset++;
    const sftpPort = await allocateFreeTcpPort(bindHost, preferredPort);
    const sftpUsername = os.userInfo().username;

    const sftpProc = await this.driver.startSftpServer({
      leaseId: params.leaseId,
      sliceDir,
      dataPath,
      bindHost,
      port: sftpPort,
      username: sftpUsername,
      consumerPublicKey: params.consumerPublicKey,
    });

    const stats = await this.driver.measureFilesystem(dataPath, params.quotaBytes);
    const info: ProvisionedDiskSlice = {
      leaseId: params.leaseId,
      sizeGb: params.sizeGb,
      quotaBytes: stats.quotaBytes,
      usedBytes: stats.usedBytes,
      loopbackPath,
      mountPath,
      dataPath,
      sftpHost: bindHost,
      sftpPort,
      sftpUsername,
      sftpRemotePath: '/',
    };

    this.activeSlices.set(params.leaseId, { info, sftpProc });
    return info;
  }

  public async measureSliceUsage(
    leaseId: string,
  ): Promise<{ quotaBytes: bigint; usedBytes: bigint } | null> {
    const entry = this.activeSlices.get(leaseId);
    if (!entry) {
      return null;
    }
    const stats = await this.driver.measureFilesystem(entry.info.dataPath, entry.info.quotaBytes);
    entry.info.usedBytes = stats.usedBytes;
    entry.info.quotaBytes = stats.quotaBytes;
    return stats;
  }

  public async releaseSlice(leaseId: string): Promise<void> {
    const entry = this.activeSlices.get(leaseId);
    const sliceDir = path.join(this.slicesDir, leaseId);
    const mountPath = entry?.info.mountPath ?? path.join(sliceDir, 'mnt');

    await this.driver.stopSftpServer(entry?.sftpProc);
    try {
      await this.driver.unmountLoopback(mountPath);
    } catch {
      // Mount may already be unmounted or not mounted after crash
    }
    this.activeSlices.delete(leaseId);
    await rm(sliceDir, { recursive: true, force: true });
  }

  public async stopAll(): Promise<void> {
    for (const [leaseId, entry] of this.activeSlices.entries()) {
      await this.driver.stopSftpServer(entry.sftpProc);
      try {
        await this.driver.unmountLoopback(entry.info.mountPath);
      } catch {
        // Best-effort cleanup on shutdown
      }
      this.activeSlices.delete(leaseId);
    }
  }
}
