import type {
  ApiErrorBody,
  ApiSuccessBody,
  DiskSliceLeaseDto,
  JobArtifactDto,
  JobDto,
  PendingDiskSliceCommandDto,
  WorkerSummaryDto,
} from '@compute/shared-types';
import type { DeviceCredentials } from './credentials.js';
import type { HardwareCapabilities, HostMetadata } from './hardware.js';

export interface ClaimedAssignment {
  job: JobDto;
  assignment: {
    id: string;
    fencingToken: number;
    leaseExpiresAt: string;
  };
}

function authHeaders(credentials?: DeviceCredentials): Record<string, string> {
  const headers: Record<string, string> = {};
  if (credentials) {
    headers['x-device-id'] = credentials.deviceId;
    headers['x-device-secret'] = credentials.deviceSecret;
  }
  return headers;
}

async function agentRequest<T>(
  baseUrl: string,
  routePath: string,
  options: {
    method?: string;
    credentials?: DeviceCredentials;
    body?: unknown;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...authHeaders(options.credentials),
  };

  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method ?? 'POST',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const payload = (await res.json()) as Partial<ApiSuccessBody<T> & ApiErrorBody>;
  if (!res.ok) {
    const message = payload.error?.message ?? `Agent request failed (${res.status})`;
    throw new Error(message);
  }
  return payload.data as T;
}

export async function enrollWithToken(
  baseUrl: string,
  enrollmentToken: string,
  host: HostMetadata,
  agentVersion: string,
): Promise<DeviceCredentials> {
  const result = await agentRequest<{
    worker: WorkerSummaryDto;
    deviceId: string;
    deviceSecret: string;
  }>(baseUrl, '/api/v1/workers/enroll', {
    body: {
      enrollmentToken,
      hostname: host.hostname,
      os: host.os,
      arch: host.arch,
      agentVersion,
    },
  });

  return {
    workerId: result.worker.id,
    deviceId: result.deviceId,
    deviceSecret: result.deviceSecret,
  };
}

export function sendHeartbeat(
  baseUrl: string,
  credentials: DeviceCredentials,
  status: 'ONLINE' | 'BUSY' | 'DRAINING',
  agentVersion: string,
  hardware?: HardwareCapabilities,
  wireguard?: { wgPublicKey?: string; wgTunnelIp?: string },
): Promise<WorkerSummaryDto> {
  return agentRequest<WorkerSummaryDto>(baseUrl, '/api/v1/workers/heartbeat', {
    credentials,
    body: {
      status,
      agentVersion,
      ...(hardware !== undefined ? { hardware } : {}),
      ...(wireguard?.wgPublicKey ? { wgPublicKey: wireguard.wgPublicKey } : {}),
      ...(wireguard?.wgTunnelIp ? { wgTunnelIp: wireguard.wgTunnelIp } : {}),
    },
  });
}

export function claimNextJob(
  baseUrl: string,
  credentials: DeviceCredentials,
): Promise<ClaimedAssignment | null> {
  return agentRequest<ClaimedAssignment | null>(baseUrl, '/api/v1/jobs/claim', {
    credentials,
  });
}

export function listWorkerInputArtifacts(
  baseUrl: string,
  credentials: DeviceCredentials,
  jobId: string,
): Promise<JobArtifactDto[]> {
  return agentRequest<JobArtifactDto[]>(baseUrl, `/api/v1/jobs/${jobId}/worker-artifacts`, {
    method: 'GET',
    credentials,
  });
}

export async function downloadWorkerArtifact(
  baseUrl: string,
  credentials: DeviceCredentials,
  jobId: string,
  artifactId: string,
): Promise<Buffer> {
  const res = await fetch(
    `${baseUrl}/api/v1/jobs/${jobId}/worker-artifacts/${artifactId}/download`,
    {
      method: 'GET',
      headers: authHeaders(credentials),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to download input artifact ${artifactId} (${res.status})`);
  }
  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

export function uploadWorkerOutputArtifact(
  baseUrl: string,
  credentials: DeviceCredentials,
  jobId: string,
  fileName: string,
  bytes: Buffer,
): Promise<JobArtifactDto> {
  return agentRequest<JobArtifactDto>(baseUrl, `/api/v1/jobs/${jobId}/worker-artifacts`, {
    method: 'POST',
    credentials,
    body: {
      fileName,
      contentType: 'application/octet-stream',
      contentBase64: bytes.toString('base64'),
    },
  });
}

export function reportJobCompletion(
  baseUrl: string,
  credentials: DeviceCredentials,
  jobId: string,
  payload: {
    assignmentId: string;
    fencingToken: number;
    succeeded: boolean;
    exitCode: number;
    billableSeconds: number;
    outputSha256?: string;
    runtimeUsed?: string;
    outputSummary?: string;
    errorMessage?: string;
  },
): Promise<unknown> {
  return agentRequest(baseUrl, `/api/v1/jobs/${jobId}/complete`, {
    credentials,
    body: payload,
  });
}

export function fetchPendingDiskSlices(
  baseUrl: string,
  credentials: DeviceCredentials,
): Promise<PendingDiskSliceCommandDto[]> {
  return agentRequest<PendingDiskSliceCommandDto[]>(
    baseUrl,
    '/api/v1/disk/leases/worker/pending',
    {
      method: 'GET',
      credentials,
    },
  );
}

export function reportDiskSliceProvisioned(
  baseUrl: string,
  credentials: DeviceCredentials,
  leaseId: string,
  payload: {
    succeeded: boolean;
    sftpHost?: string;
    sftpPort?: number;
    sftpUsername?: string;
    sftpRemotePath?: string;
    loopbackPath?: string;
    mountPath?: string;
    quotaBytes?: string;
    usedBytes?: string;
    errorMessage?: string;
  },
): Promise<DiskSliceLeaseDto> {
  return agentRequest<DiskSliceLeaseDto>(
    baseUrl,
    `/api/v1/disk/leases/${leaseId}/provisioned`,
    {
      credentials,
      body: payload,
    },
  );
}

export function reportDiskSliceUsage(
  baseUrl: string,
  credentials: DeviceCredentials,
  leaseId: string,
  payload: { usedBytes: string; quotaBytes?: string },
): Promise<DiskSliceLeaseDto> {
  return agentRequest<DiskSliceLeaseDto>(baseUrl, `/api/v1/disk/leases/${leaseId}/usage`, {
    credentials,
    body: payload,
  });
}

export function reportDiskSliceReleased(
  baseUrl: string,
  credentials: DeviceCredentials,
  leaseId: string,
  payload: { succeeded: boolean; errorMessage?: string },
): Promise<DiskSliceLeaseDto> {
  return agentRequest<DiskSliceLeaseDto>(
    baseUrl,
    `/api/v1/disk/leases/${leaseId}/released`,
    {
      credentials,
      body: payload,
    },
  );
}
