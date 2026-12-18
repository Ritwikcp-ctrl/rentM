import type {
  ApiErrorBody,
  ApiSuccessBody,
  AuthTokenResponseDto,
  AuthUserDto,
  ErrorCode,
  JobArtifactDto,
  JobDetailDto,
  JobDto,
  ResourceOfferDto,
  WalletSummaryDto,
  WorkerSummaryDto,
} from '@compute/shared-types';
import type {
  CreateJobInput,
  CreateOfferInput,
  CreateWorkerInput,
  DepositInput,
  LoginInput,
  RegisterInput,
  UpdateOfferInput,
  UploadArtifactInput,
} from '@compute/validation';

export interface OfferFilters {
  minCpuCores?: number;
  minRamMb?: number;
  minGpuCount?: number;
  maxPricePerHourCents?: number;
}

export interface WalletTransactionDto {
  id: string;
  type: string;
  status: string;
  amountCents: string;
  balanceAfterCents: string;
  description: string | null;
  jobId: string | null;
  createdAt: string;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

export function getApiBaseUrl(): string {
  return process.env['NEXT_PUBLIC_API_URL'] ?? 'http://127.0.0.1:4000';
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    baseUrl?: string;
  } = {},
): Promise<T> {
  const baseUrl = options.baseUrl ?? getApiBaseUrl();
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (options.token) {
    headers['authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const payload = (await res.json()) as Partial<ApiSuccessBody<T> & ApiErrorBody>;
  if (!res.ok) {
    const code = payload.error?.code ?? 'INTERNAL_ERROR';
    const message = payload.error?.message ?? `Request failed with status ${res.status}`;
    throw new ApiClientError(res.status, code, message);
  }
  if (payload.data === undefined) {
    throw new ApiClientError(res.status, 'INTERNAL_ERROR', 'Missing response data payload');
  }
  return payload.data;
}

export function registerAccount(input: RegisterInput, baseUrl?: string): Promise<AuthTokenResponseDto> {
  return apiRequest<AuthTokenResponseDto>('/api/v1/auth/register', {
    method: 'POST',
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function loginAccount(input: LoginInput, baseUrl?: string): Promise<AuthTokenResponseDto> {
  return apiRequest<AuthTokenResponseDto>('/api/v1/auth/login', {
    method: 'POST',
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function fetchCurrentUser(token: string, baseUrl?: string): Promise<AuthUserDto> {
  return apiRequest<AuthUserDto>('/api/v1/auth/me', {
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function listOffers(
  filters: OfferFilters = {},
  baseUrl?: string,
): Promise<ResourceOfferDto[]> {
  const params = new URLSearchParams();
  if (filters.minCpuCores !== undefined) {
    params.set('minCpuCores', String(filters.minCpuCores));
  }
  if (filters.minRamMb !== undefined) {
    params.set('minRamMb', String(filters.minRamMb));
  }
  if (filters.minGpuCount !== undefined) {
    params.set('minGpuCount', String(filters.minGpuCount));
  }
  if (filters.maxPricePerHourCents !== undefined) {
    params.set('maxPricePerHourCents', String(filters.maxPricePerHourCents));
  }
  const query = params.toString();
  const path = query ? `/api/v1/offers?${query}` : '/api/v1/offers';
  return apiRequest<ResourceOfferDto[]>(path, {
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function createOffer(
  token: string,
  input: CreateOfferInput,
  baseUrl?: string,
): Promise<ResourceOfferDto> {
  return apiRequest<ResourceOfferDto>('/api/v1/offers', {
    method: 'POST',
    token,
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function updateOffer(
  token: string,
  offerId: string,
  input: UpdateOfferInput,
  baseUrl?: string,
): Promise<ResourceOfferDto> {
  return apiRequest<ResourceOfferDto>(`/api/v1/offers/${offerId}`, {
    method: 'PATCH',
    token,
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function listMyOffers(token: string, baseUrl?: string): Promise<ResourceOfferDto[]> {
  return apiRequest<ResourceOfferDto[]>('/api/v1/offers/mine', {
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function listWorkers(token: string, baseUrl?: string): Promise<WorkerSummaryDto[]> {
  return apiRequest<WorkerSummaryDto[]>('/api/v1/workers', {
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function registerWorker(
  token: string,
  input: CreateWorkerInput,
  baseUrl?: string,
): Promise<{ worker: WorkerSummaryDto; enrollmentToken: string }> {
  return apiRequest<{ worker: WorkerSummaryDto; enrollmentToken: string }>('/api/v1/workers', {
    method: 'POST',
    token,
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function fetchWallet(token: string, baseUrl?: string): Promise<WalletSummaryDto> {
  return apiRequest<WalletSummaryDto>('/api/v1/wallet', {
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function depositFunds(
  token: string,
  input: DepositInput,
  baseUrl?: string,
): Promise<{ wallet: WalletSummaryDto; transactionId: string }> {
  return apiRequest<{ wallet: WalletSummaryDto; transactionId: string }>('/api/v1/wallet/deposit', {
    method: 'POST',
    token,
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function listTransactions(
  token: string,
  baseUrl?: string,
): Promise<WalletTransactionDto[]> {
  return apiRequest<WalletTransactionDto[]>('/api/v1/wallet/transactions', {
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function submitJob(
  token: string,
  input: CreateJobInput,
  baseUrl?: string,
): Promise<JobDto> {
  return apiRequest<JobDto>('/api/v1/jobs', {
    method: 'POST',
    token,
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function listJobs(token: string, baseUrl?: string): Promise<JobDto[]> {
  return apiRequest<JobDto[]>('/api/v1/jobs', {
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function getJobDetail(
  token: string,
  jobId: string,
  baseUrl?: string,
): Promise<JobDetailDto> {
  return apiRequest<JobDetailDto>(`/api/v1/jobs/${jobId}`, {
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function cancelJob(token: string, jobId: string, baseUrl?: string): Promise<JobDto> {
  return apiRequest<JobDto>(`/api/v1/jobs/${jobId}/cancel`, {
    method: 'POST',
    token,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export function uploadJobArtifact(
  token: string,
  jobId: string,
  input: UploadArtifactInput,
  baseUrl?: string,
): Promise<JobArtifactDto> {
  return apiRequest<JobArtifactDto>(`/api/v1/jobs/${jobId}/artifacts`, {
    method: 'POST',
    token,
    body: input,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });
}

export async function downloadJobArtifactBlob(
  token: string,
  jobId: string,
  artifactId: string,
  baseUrl?: string,
): Promise<Blob> {
  const root = baseUrl ?? getApiBaseUrl();
  const res = await fetch(`${root}/api/v1/jobs/${jobId}/artifacts/${artifactId}/download`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new ApiClientError(res.status, 'INTERNAL_ERROR', 'Failed to download artifact');
  }
  return res.blob();
}
