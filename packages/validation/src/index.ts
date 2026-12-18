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
  supportsNvidiaRuntime: z.boolean().default(false),
});

export const heartbeatSchema = z.object({
  status: z.enum(['ONLINE', 'BUSY', 'DRAINING']).default('ONLINE'),
  agentVersion: z.string().trim().min(1).max(32).optional(),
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

// ============================================================================
// Job Schemas
// ============================================================================

export const createJobSchema = z.object({
  offerId: z.string().uuid(),
  imageRef: z.string().trim().min(1).max(255),
  command: z.array(z.string().min(1)).min(1).max(64),
  envVars: z.record(z.string(), z.string()).optional(),
  cpuCoresLimit: z.number().int().min(1).max(1024),
  ramMbLimit: z.number().int().min(128),
  diskGbLimit: z.number().int().min(1),
  gpuCountLimit: z.number().int().min(0).max(64).default(0),
  timeoutSec: z.number().int().min(10).max(86400).default(3600),
  maxBudgetCents: z.number().int().min(1).max(100_000_000),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export const completeJobSchema = z.object({
  assignmentId: z.string().uuid(),
  fencingToken: z.number().int().min(1),
  succeeded: z.boolean(),
  exitCode: z.number().int(),
  billableSeconds: z.number().int().min(0).max(604800),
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
export type UploadArtifactInput = z.infer<typeof uploadArtifactSchema>;
