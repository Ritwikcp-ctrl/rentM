import {
  claimNextJob,
  downloadWorkerArtifact,
  enrollWithToken,
  fetchPendingDiskSlices,
  listWorkerInputArtifacts,
  reportDiskSliceProvisioned,
  reportDiskSliceReleased,
  reportDiskSliceUsage,
  reportJobCompletion,
  sendHeartbeat,
  uploadWorkerOutputArtifact,
} from './api.js';
import type { AgentConfig } from './config.js';
import {
  computeDeterministicOutputSha256,
  DockerGvisorRunner,
  executeBatchContainerJob,
  type ContainerCommandRunner,
} from './container-executor.js';
import {
  loadCredentials,
  saveCredentials,
  type DeviceCredentials,
} from './credentials.js';
import {
  DiskSliceManager,
  probeWireGuardInterface,
  type DiskSliceSystemDriver,
} from './disk-slice.js';
import { executeJobCommand, type JobFileEntry } from './executor.js';
import { collectHardwareSpec, collectHostMetadata } from './hardware.js';

/**
 * Coordinates worker enrollment, periodic hardware heartbeats, disk-slice
 * provisioning/teardown, job claiming, command execution, and completion reporting.
 */
export class WorkerAgent {
  private readonly config: AgentConfig;
  private readonly diskSlices: DiskSliceManager;
  private readonly containerRunner: ContainerCommandRunner;
  private credentials: DeviceCredentials | null = null;
  private busy = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    config: AgentConfig,
    options?: {
      diskSliceDriver?: DiskSliceSystemDriver;
      containerRunner?: ContainerCommandRunner;
    },
  ) {
    this.config = config;
    this.diskSlices = new DiskSliceManager({
      slicesDir: config.diskSlicesDir,
      bindHost: config.sftpBindHost,
      portBase: config.sftpPortBase,
      ...(options?.diskSliceDriver ? { driver: options.diskSliceDriver } : {}),
    });
    this.containerRunner = options?.containerRunner ?? new DockerGvisorRunner();
  }

  /**
   * Load existing device credentials or enroll with the one-time token.
   */
  public async ensureEnrolled(): Promise<DeviceCredentials> {
    if (this.credentials) {
      return this.credentials;
    }

    const existing = await loadCredentials(this.config.credentialsPath);
    if (existing) {
      this.credentials = existing;
      return existing;
    }

    if (!this.config.enrollmentToken) {
      throw new Error(
        `No credentials found at ${this.config.credentialsPath} and no --token / ENROLLMENT_TOKEN provided`,
      );
    }

    const host = collectHostMetadata();
    const enrolled = await enrollWithToken(
      this.config.apiBaseUrl,
      this.config.enrollmentToken,
      host,
      this.config.agentVersion,
    );
    await saveCredentials(this.config.credentialsPath, enrolled);
    this.credentials = enrolled;
    return enrolled;
  }

  /**
   * Send a single heartbeat with current host hardware specs and WireGuard tunnel info.
   */
  public async heartbeatOnce(): Promise<void> {
    const creds = await this.ensureEnrolled();
    const hardware = collectHardwareSpec();
    const wireguard = probeWireGuardInterface(
      this.config.wgInterface,
      this.config.wgPublicKey,
      this.config.wgTunnelIp,
    );
    const status = this.busy ? 'BUSY' : 'ONLINE';
    await sendHeartbeat(
      this.config.apiBaseUrl,
      creds,
      status,
      this.config.agentVersion,
      hardware,
      wireguard,
    );
  }

  /**
   * Poll for pending disk-slice provisioning or release commands and report active usage.
   */
  public async syncDiskSlicesOnce(): Promise<number> {
    const creds = await this.ensureEnrolled();
    const commands = await fetchPendingDiskSlices(this.config.apiBaseUrl, creds);
    let processed = 0;

    for (const cmd of commands) {
      if (cmd.action === 'PROVISION') {
        try {
          const provisioned = await this.diskSlices.provisionSlice({
            leaseId: cmd.leaseId,
            sizeGb: cmd.sizeGb,
            quotaBytes: BigInt(cmd.quotaBytes),
            consumerPublicKey: cmd.consumerPublicKey,
            wgTunnelIp: cmd.wgTunnelIp ?? this.config.wgTunnelIp ?? null,
          });
          await reportDiskSliceProvisioned(this.config.apiBaseUrl, creds, cmd.leaseId, {
            succeeded: true,
            sftpHost: provisioned.sftpHost,
            sftpPort: provisioned.sftpPort,
            sftpUsername: provisioned.sftpUsername,
            sftpRemotePath: provisioned.sftpRemotePath,
            loopbackPath: provisioned.loopbackPath,
            mountPath: provisioned.mountPath,
            quotaBytes: provisioned.quotaBytes.toString(),
            usedBytes: provisioned.usedBytes.toString(),
          });
        } catch (err) {
          await this.diskSlices.releaseSlice(cmd.leaseId).catch(() => {});
          await reportDiskSliceProvisioned(this.config.apiBaseUrl, creds, cmd.leaseId, {
            succeeded: false,
            errorMessage: err instanceof Error ? err.message : 'Disk slice provisioning failed',
          });
        }
        processed += 1;
      } else if (cmd.action === 'RELEASE') {
        try {
          await this.diskSlices.releaseSlice(cmd.leaseId);
          await reportDiskSliceReleased(this.config.apiBaseUrl, creds, cmd.leaseId, {
            succeeded: true,
          });
        } catch (err) {
          await reportDiskSliceReleased(this.config.apiBaseUrl, creds, cmd.leaseId, {
            succeeded: false,
            errorMessage: err instanceof Error ? err.message : 'Disk slice release failed',
          });
        }
        processed += 1;
      }
    }

    for (const active of this.diskSlices.getActiveSlices()) {
      const usage = await this.diskSlices.measureSliceUsage(active.leaseId);
      if (usage) {
        await reportDiskSliceUsage(this.config.apiBaseUrl, creds, active.leaseId, {
          usedBytes: usage.usedBytes.toString(),
          quotaBytes: usage.quotaBytes.toString(),
        }).catch(() => {});
      }
    }

    return processed;
  }

  /**
   * Claim at most one queued job, execute it, and report results.
   * Returns the processed job ID, or null when the queue was empty.
   */
  public async pollAndExecuteOnce(): Promise<string | null> {
    if (this.busy) {
      return null;
    }
    const creds = await this.ensureEnrolled();
    const claimed = await claimNextJob(this.config.apiBaseUrl, creds);
    if (!claimed) {
      return null;
    }

    this.busy = true;
    try {
      const inputArtifacts = await listWorkerInputArtifacts(
        this.config.apiBaseUrl,
        creds,
        claimed.job.id,
      );
      const inputFiles: JobFileEntry[] = [];
      for (const artifact of inputArtifacts) {
        const bytes = await downloadWorkerArtifact(
          this.config.apiBaseUrl,
          creds,
          claimed.job.id,
          artifact.id,
        );
        inputFiles.push({ fileName: artifact.fileName, bytes });
      }

      const useGvisor =
        this.config.executionMode === 'gvisor' ||
        (this.config.executionMode === 'auto' && this.containerRunner.checkGvisorAvailable());

      let succeeded: boolean;
      let exitCode: number;
      let billableSeconds: number;
      let outputSummary: string;
      let outputFiles: JobFileEntry[];
      let outputSha256: string;
      let runtimeUsed: string;
      let errorMessage: string | undefined;

      if (useGvisor) {
        const batchResult = await executeBatchContainerJob(
          {
            jobId: claimed.job.id,
            jobType: claimed.job.jobType ?? 'OFFLINE_BATCH',
            imageRef: claimed.job.imageRef ?? 'alpine:3.20',
            command: claimed.job.command,
            egressAllowlist: claimed.job.egressAllowlist ?? [],
            inputArtifactUris: claimed.job.inputArtifactUris ?? [],
            outputArtifactUris: claimed.job.outputArtifactUris ?? [],
            cpuCoresLimit: claimed.job.cpuCoresLimit ?? 1,
            ramMbLimit: claimed.job.ramMbLimit ?? 512,
            pidsLimit: claimed.job.pidsLimit ?? 64,
            ioMaxBps: claimed.job.ioMaxBps ?? null,
            timeoutSec: claimed.job.timeoutSec,
            workDir: this.config.workDir,
            inputFiles,
          },
          this.containerRunner,
        );
        succeeded = batchResult.succeeded;
        exitCode = batchResult.exitCode;
        billableSeconds = batchResult.billableSeconds;
        outputSummary = batchResult.outputSummary;
        outputFiles = batchResult.outputFiles;
        outputSha256 = batchResult.outputSha256;
        runtimeUsed = batchResult.runtimeUsed;
        errorMessage = batchResult.errorMessage;
      } else {
        const localResult = await executeJobCommand({
          jobId: claimed.job.id,
          command: claimed.job.command,
          timeoutSec: claimed.job.timeoutSec,
          workDir: this.config.workDir,
          inputFiles,
        });
        succeeded = localResult.succeeded;
        exitCode = localResult.exitCode;
        billableSeconds = localResult.billableSeconds;
        outputSummary = localResult.outputSummary;
        outputFiles = localResult.outputFiles;
        outputSha256 = computeDeterministicOutputSha256(outputFiles, outputSummary);
        runtimeUsed = 'local-sandbox';
        errorMessage = localResult.errorMessage;
      }

      for (const outFile of outputFiles) {
        await uploadWorkerOutputArtifact(
          this.config.apiBaseUrl,
          creds,
          claimed.job.id,
          outFile.fileName,
          outFile.bytes,
        );
      }

      await reportJobCompletion(this.config.apiBaseUrl, creds, claimed.job.id, {
        assignmentId: claimed.assignment.id,
        fencingToken: claimed.assignment.fencingToken,
        succeeded,
        exitCode,
        billableSeconds,
        outputSha256,
        runtimeUsed,
        ...(outputSummary ? { outputSummary } : {}),
        ...(errorMessage ? { errorMessage } : {}),
      });

      return claimed.job.id;
    } finally {
      this.busy = false;
    }
  }

  /**
   * Start background heartbeat, disk-slice sync, and job polling loops.
   */
  public async start(): Promise<void> {
    const creds = await this.ensureEnrolled();
    console.log(`@compute/agent enrolled as worker ${creds.workerId} (${creds.deviceId})`);

    await this.heartbeatOnce();
    await this.syncDiskSlicesOnce();
    await this.pollAndExecuteOnce();

    this.heartbeatTimer = setInterval(() => {
      void this.heartbeatOnce().catch((err) => {
        console.error('Heartbeat failed:', err);
      });
    }, this.config.heartbeatIntervalSec * 1000);

    this.pollTimer = setInterval(() => {
      void this.syncDiskSlicesOnce().catch((err) => {
        console.error('Disk slice sync failed:', err);
      });
      void this.pollAndExecuteOnce().catch((err) => {
        console.error('Job poll failed:', err);
      });
    }, this.config.pollIntervalSec * 1000);
  }

  /**
   * Stop background timers and active SFTP/loopback slice processes cleanly.
   */
  public async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    await this.diskSlices.stopAll();
  }
}
