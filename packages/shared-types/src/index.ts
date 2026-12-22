export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INSUFFICIENT_FUNDS'
  | 'INVALID_STATE'
  | 'INTERNAL_ERROR';

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

export interface ApiSuccessBody<T> {
  data: T;
}

export type RoleName = 'CONSUMER' | 'PROVIDER' | 'ADMIN';

export interface AuthUserDto {
  id: string;
  email: string;
  displayName: string;
  role: RoleName;
  providerProfileId: string | null;
  consumerProfileId: string | null;
}

export interface AuthTokenResponseDto {
  accessToken: string;
  refreshToken: string;
  user: AuthUserDto;
}

export interface HardwareSpecDto {
  cpuModel: string;
  cpuCores: number;
  cpuThreads: number;
  ramTotalMb: number;
  ramAvailableMb: number;
  diskTotalGb: number;
  diskAvailableGb: number;
  gpuCount: number;
  gpuModel: string | null;
  gpuVramMb: number | null;
  runtimeVersion: string | null;
  supportsGvisor: boolean;
  reportedAt: string;
}

export interface WorkerSummaryDto {
  id: string;
  name: string;
  status: string;
  missedHeartbeats: number;
  os: string | null;
  arch: string | null;
  agentVersion: string | null;
  lastHeartbeatAt: string | null;
  enrolledAt: string | null;
  wgPublicKey: string | null;
  wgTunnelIp: string | null;
  wgLastHandshakeAt: string | null;
  hardwareSpec?: HardwareSpecDto | null;
}

export type DiskSliceStatusName =
  | 'PROVISIONING'
  | 'ACTIVE'
  | 'RELEASING'
  | 'TERMINATED'
  | 'FAILED';

export interface DiskOfferDto {
  id: string;
  workerId: string;
  title: string;
  description: string | null;
  diskGbAllocated: number;
  pricePerHourCents: number;
  currency: string;
  minDurationSec: number;
  maxDurationSec: number;
  status: string;
}

export interface DiskSliceLeaseDto {
  id: string;
  consumerId: string;
  offerId: string;
  workerId: string;
  status: DiskSliceStatusName;
  sizeGb: number;
  quotaBytes: string;
  usedBytes: string;
  sftpHost: string | null;
  sftpPort: number | null;
  sftpUsername: string | null;
  sftpRemotePath: string | null;
  maxBudgetCents: string;
  heldAmountCents: string;
  grossAmountCents: string;
  platformFeeCents: string;
  providerNetCents: string;
  billingStatus: string;
  errorMessage: string | null;
  provisionedAt: string | null;
  terminatedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface PendingDiskSliceCommandDto {
  leaseId: string;
  action: 'PROVISION' | 'RELEASE';
  sizeGb: number;
  quotaBytes: string;
  consumerPublicKey: string;
  wgTunnelIp: string | null;
  expiresAt: string;
}

export interface ResourceOfferDto {
  id: string;
  workerId: string;
  title: string;
  description: string | null;
  cpuCoresAllocated: number;
  ramMbAllocated: number;
  diskGbAllocated: number;
  gpuCountAllocated: number;
  pricePerHourCents: number;
  currency: string;
  minDurationSec: number;
  maxDurationSec: number;
  status: string;
}

export interface WalletSummaryDto {
  id: string;
  currency: string;
  availableCents: string;
  heldCents: string;
}

export interface JobDto {
  id: string;
  consumerId: string;
  offerId: string | null;
  status: string;
  jobType: string;
  imageRef: string;
  command: string[];
  egressAllowlist: string[];
  inputArtifactUris: string[];
  outputArtifactUris: string[];
  cpuCoresLimit: number;
  ramMbLimit: number;
  diskGbLimit: number;
  pidsLimit: number;
  ioMaxBps: number | null;
  gpuCountLimit: number;
  timeoutSec: number;
  deterministic: boolean;
  redundancyCount: number;
  verifiedOutputSha256: string | null;
  maxBudgetCents: string;
  exitCode: number | null;
  outputSummary: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface JobArtifactDto {
  id: string;
  jobId: string;
  kind: 'INPUT' | 'OUTPUT' | 'LOG';
  status: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: string | null;
  sha256: string | null;
  createdAt: string;
}

export interface JobDetailDto extends JobDto {
  assignments: Array<{
    id: string;
    workerId: string;
    fencingToken: number;
    status: string;
    leaseExpiresAt: string;
    outputSha256: string | null;
    runtimeUsed: string | null;
  }>;
  billing: {
    heldAmountCents: string;
    grossAmountCents: string;
    platformFeeCents: string;
    providerNetCents: string;
    status: string;
  } | null;
  artifacts: JobArtifactDto[];
}
