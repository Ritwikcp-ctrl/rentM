import {
  claimNextJob,
  downloadWorkerArtifact,
  enrollWithToken,
  listWorkerInputArtifacts,
  reportJobCompletion,
  sendHeartbeat,
  uploadWorkerOutputArtifact,
} from './api.js';
import type { AgentConfig } from './config.js';
import {
  loadCredentials,
  saveCredentials,
  type DeviceCredentials,
} from './credentials.js';
import { executeJobCommand, type JobFileEntry } from './executor.js';
import { collectHardwareSpec, collectHostMetadata } from './hardware.js';

/**
 * Coordinates worker enrollment, periodic hardware heartbeats, job claiming,
 * sandboxed command execution, and completion settlement reporting.
 */
export class WorkerAgent {
  private readonly config: AgentConfig;
  private credentials: DeviceCredentials | null = null;
  private busy = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config: AgentConfig) {
    this.config = config;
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
   * Send a single heartbeat with current host hardware specs.
   */
  public async heartbeatOnce(): Promise<void> {
    const creds = await this.ensureEnrolled();
    const hardware = collectHardwareSpec();
    const status = this.busy ? 'BUSY' : 'ONLINE';
    await sendHeartbeat(
      this.config.apiBaseUrl,
      creds,
      status,
      this.config.agentVersion,
      hardware,
    );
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

      const result = await executeJobCommand({
        jobId: claimed.job.id,
        command: claimed.job.command,
        timeoutSec: claimed.job.timeoutSec,
        workDir: this.config.workDir,
        inputFiles,
      });

      for (const outFile of result.outputFiles) {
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
        succeeded: result.succeeded,
        exitCode: result.exitCode,
        billableSeconds: result.billableSeconds,
        ...(result.outputSummary ? { outputSummary: result.outputSummary } : {}),
        ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
      });

      return claimed.job.id;
    } finally {
      this.busy = false;
    }
  }

  /**
   * Start background heartbeat and job polling loops.
   */
  public async start(): Promise<void> {
    const creds = await this.ensureEnrolled();
    console.log(`@compute/agent enrolled as worker ${creds.workerId} (${creds.deviceId})`);

    await this.heartbeatOnce();
    await this.pollAndExecuteOnce();

    this.heartbeatTimer = setInterval(() => {
      void this.heartbeatOnce().catch((err) => {
        console.error('Heartbeat failed:', err);
      });
    }, this.config.heartbeatIntervalSec * 1000);

    this.pollTimer = setInterval(() => {
      void this.pollAndExecuteOnce().catch((err) => {
        console.error('Job poll failed:', err);
      });
    }, this.config.pollIntervalSec * 1000);
  }

  /**
   * Stop background timers cleanly.
   */
  public stop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
