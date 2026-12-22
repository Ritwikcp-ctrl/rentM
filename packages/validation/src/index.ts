import { z } from 'zod';

// ============================================================================
// Auth Schemas
// ============================================================================

export const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(2).max(80),
  role: z.enum(['CONSUMER', 'PROVIDER']).default('CONSUMER'),
  organizationName: z.string().trim().min(1).max(120).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1),
});

// ============================================================================
// Worker & Enrollment Schemas
// ============================================================================

export const createWorkerSchema = z.object({
  name: z.string().trim().min(2).max(80),
});

export const enrollWorkerSchema = z.object({
  enrollmentToken: z.string().min(16),
  hostname: z.string().trim().min(1).max(255),
  os: z.string().trim().min(1).max(64),
  arch: z.string().trim().min(1).max(32),
  agentVersion: z.string().trim().min(1).max(32),
});

export const hardwareSpecInputSchema = z.object({
  cpuModel: z.string().trim().min(1).max(160),
  cpuCores: z.number().int().min(1).max(1024),
  cpuThreads: z.number().int().min(1).max(2048),
  ramTotalMb: z.number().int().min(256),
  ramAvailableMb: z.number().int().min(0),
  diskTotalGb: z.number().int().min(1),
  diskAvailableGb: z.number().int().min(0),
  gpuCount: z.number().int().min(0).max(64).default(0),
  gpuModel: z.string().trim().max(160).optional(),
  gpuVramMb: z.number().int().min(0).optional(),
  runtimeVersion: z.string().trim().max(64).optional(),
  supportsGvisor: z.boolean().default(false),
  supportsNvidiaRuntime: z.boolean().default(false),
});

export const heartbeatSchema = z.object({
  status: z.enum(['ONLINE', 'BUSY', 'DRAINING']).default('ONLINE'),
  agentVersion: z.string().trim().min(1).max(32).optional(),
  wgPublicKey: z.string().trim().min(32).max(128).optional(),
  wgTunnelIp: z.string().trim().min(7).max(64).optional(),
  hardware: hardwareSpecInputSchema.optional(),
});

// ============================================================================
// Resource Offer Schemas
// ============================================================================

export const createOfferSchema = z.object({
  workerId: z.string().uuid(),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(1000).optional(),
  cpuCoresAllocated: z.number().int().min(1).max(1024),
  ramMbAllocated: z.number().int().min(256),
  diskGbAllocated: z.number().int().min(1),
  gpuCountAllocated: z.number().int().min(0).max(64).default(0),
  pricePerHourCents: z.number().int().min(1).max(1_000_000),
  minDurationSec: z.number().int().min(10).max(86400).default(60),
  maxDurationSec: z.number().int().min(60).max(604800).default(86400),
});

export const updateOfferSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  pricePerHourCents: z.number().int().min(1).max(1_000_000).optional(),
  status: z.enum(['ACTIVE', 'PAUSED', 'ARCHIVED']).optional(),
});

export const listOffersQuerySchema = z.object({
  minCpuCores: z.coerce.number().int().min(1).optional(),
  minRamMb: z.coerce.number().int().min(1).optional(),
  minGpuCount: z.coerce.number().int().min(0).optional(),
  maxPricePerHourCents: z.coerce.number().int().min(1).optional(),
});

// ============================================================================
// Billing & Wallet Schemas
// ============================================================================

export const depositSchema = z.object({
  amountCents: z.number().int().min(100).max(100_000_000),
  idempotencyKey: z.string().trim().min(8).max(128),
  description: z.string().trim().max(255).optional(),
});

export const createPaymentCheckoutSchema = z.object({
  provider: z.enum(['STRIPE', 'RAZORPAY']),
  amountCents: z.number().int().min(100).max(100_000_000),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const paymentWebhookSchema = z.object({
  provider: z.enum(['STRIPE', 'RAZORPAY']),
  eventId: z.string().trim().min(6).max(128),
  userId: z.string().uuid(),
  amountCents: z.number().int().min(100).max(100_000_000),
  status: z.enum(['succeeded', 'failed']),
});

// ============================================================================
// Job Schemas
// ============================================================================

export const JOB_TYPES = ['OFFLINE_BATCH', 'DETERMINISTIC_COMPUTE', 'ARTIFACT_PIPELINE'] as const;

export const createJobSchema = z.object({
  offerId: z.string().uuid().optional(),
  jobType: z.enum(JOB_TYPES).default('OFFLINE_BATCH'),
  imageRef: z.string().trim().min(1).max(255),
  command: z.array(z.string().min(1)).min(1).max(64),
  envVars: z.record(z.string(), z.string()).optional(),
  egressAllowlist: z.array(z.string().trim().min(1).max(255)).max(32).default([]),
  inputArtifactUris: z.array(z.string().trim().min(1).max(512)).max(32).default([]),
  outputArtifactUris: z.array(z.string().trim().min(1).max(512)).max(32).default([]),
  cpuCoresLimit: z.number().int().min(1).max(1024),
  ramMbLimit: z.number().int().min(128),
  diskGbLimit: z.number().int().min(1),
  pidsLimit: z.number().int().min(4).max(4096).default(64),
  ioMaxBps: z.number().int().min(1_048_576).max(10_737_418_240).optional(),
  gpuCountLimit: z.number().int().min(0).max(64).default(0),
  timeoutSec: z.number().int().min(10).max(86400).default(3600),
  deterministic: z.boolean().default(false),
  maxBudgetCents: z.number().int().min(1).max(100_000_000),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const completeJobSchema = z.object({
  assignmentId: z.string().uuid(),
  fencingToken: z.number().int().min(1),
  succeeded: z.boolean(),
  exitCode: z.number().int(),
  billableSeconds: z.number().int().min(0).max(604800),
  outputSha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/).optional(),
  runtimeUsed: z.string().trim().min(1).max(64).optional(),
  errorMessage: z.string().trim().max(2000).optional(),
  outputSummary: z.string().trim().max(5000).optional(),
});

export const uploadArtifactSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/, 'File name may only contain letters, numbers, ., _, and -'),
  contentType: z.string().trim().max(120).default('application/octet-stream'),
  contentBase64: z.string().min(1).max(7_000_000),
});

// ============================================================================
// Disk Slice Schemas (Loopback ext4 + SFTP over WireGuard)
// ============================================================================

const SSH_PUBLIC_KEY_REGEX =
  /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521)\s+[A-Za-z0-9+/=]+(?:\s+[^\r\n]*)?$/;

export const createDiskOfferSchema = z.object({
  workerId: z.string().uuid(),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(1000).optional(),
  diskGbAllocated: z.number().int().min(1).max(100_000),
  pricePerHourCents: z.number().int().min(1).max(1_000_000),
  minDurationSec: z.number().int().min(60).max(2_592_000).default(3600),
  maxDurationSec: z.number().int().min(60).max(2_592_000).default(2_592_000),
});

export const updateDiskOfferSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  pricePerHourCents: z.number().int().min(1).max(1_000_000).optional(),
  status: z.enum(['ACTIVE', 'PAUSED', 'ARCHIVED']).optional(),
});

export const listDiskOffersQuerySchema = z.object({
  minDiskGb: z.coerce.number().int().min(1).optional(),
  maxPricePerHourCents: z.coerce.number().int().min(1).optional(),
});

export const createDiskLeaseSchema = z.object({
  offerId: z.string().uuid(),
  sizeGb: z.number().int().min(1).max(100_000),
  durationSec: z.number().int().min(60).max(2_592_000).default(3600),
  consumerPublicKey: z
    .string()
    .trim()
    .min(32)
    .max(2048)
    .regex(SSH_PUBLIC_KEY_REGEX, 'Must be a valid OpenSSH public key (e.g. ssh-ed25519 ...)'),
  maxBudgetCents: z.number().int().min(1).max(100_000_000),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const reportDiskProvisionedSchema = z.object({
  succeeded: z.boolean(),
  sftpHost: z.string().trim().min(1).max(255).optional(),
  sftpPort: z.number().int().min(1).max(65535).optional(),
  sftpUsername: z.string().trim().min(1).max(64).optional(),
  sftpRemotePath: z.string().trim().min(1).max(255).optional(),
  loopbackPath: z.string().trim().min(1).max(255).optional(),
  mountPath: z.string().trim().min(1).max(255).optional(),
  quotaBytes: z.coerce.bigint().positive().optional(),
  usedBytes: z.coerce.bigint().nonnegative().optional(),
  errorMessage: z.string().trim().max(2000).optional(),
});

export const reportDiskUsageSchema = z.object({
  usedBytes: z.coerce.bigint().nonnegative(),
  quotaBytes: z.coerce.bigint().positive().optional(),
});

export const reportDiskReleasedSchema = z.object({
  succeeded: z.boolean(),
  errorMessage: z.string().trim().max(2000).optional(),
});

export type CreateDiskOfferInput = z.infer<typeof createDiskOfferSchema>;
export type UpdateDiskOfferInput = z.infer<typeof updateDiskOfferSchema>;
export type CreateDiskLeaseInput = z.infer<typeof createDiskLeaseSchema>;
export type ReportDiskProvisionedInput = z.infer<typeof reportDiskProvisionedSchema>;
export type ReportDiskUsageInput = z.infer<typeof reportDiskUsageSchema>;
export type ReportDiskReleasedInput = z.infer<typeof reportDiskReleasedSchema>;

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateWorkerInput = z.infer<typeof createWorkerSchema>;
export type EnrollWorkerInput = z.infer<typeof enrollWorkerSchema>;
export type HeartbeatInput = z.infer<typeof heartbeatSchema>;
export type CreateOfferInput = z.infer<typeof createOfferSchema>;
export type UpdateOfferInput = z.infer<typeof updateOfferSchema>;
export type CreateJobInput = z.infer<typeof createJobSchema>;
export type CompleteJobInput = z.infer<typeof completeJobSchema>;
export type DepositInput = z.infer<typeof depositSchema>;
export type CreatePaymentCheckoutInput = z.infer<typeof createPaymentCheckoutSchema>;
export type PaymentWebhookInput = z.infer<typeof paymentWebhookSchema>;
export type UploadArtifactInput = z.infer<typeof uploadArtifactSchema>;
