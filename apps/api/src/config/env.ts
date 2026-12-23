export interface AppConfig {
  nodeEnv: string;
  port: number;
  webUrl: string;
  jwtAccessSecret: string;
  jwtAccessTtl: string;
  jwtRefreshSecret: string;
  jwtRefreshTtl: string;
  paymentWebhookSecret: string;
  artifactsDir: string;
  workerHeartbeatIntervalSec: number;
  workerOfflineThresholdSec: number;
  maxMissedHeartbeats: number;
}

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Load runtime configuration from environment variables with safe development defaults.
 */
export function loadConfig(): AppConfig {
  return {
    nodeEnv: process.env['NODE_ENV'] ?? 'development',
    port: readInt('API_PORT', 4000),
    webUrl: process.env['WEB_URL'] ?? 'http://localhost:3000',
    jwtAccessSecret:
      process.env['JWT_ACCESS_SECRET'] ?? 'dev-change-me-access-secret-min-32-chars',
    jwtAccessTtl: process.env['JWT_ACCESS_TTL'] ?? '15m',
    jwtRefreshSecret:
      process.env['JWT_REFRESH_SECRET'] ?? 'dev-change-me-refresh-secret-min-32-chars',
    jwtRefreshTtl: process.env['JWT_REFRESH_TTL'] ?? '7d',
    paymentWebhookSecret:
      process.env['PAYMENT_WEBHOOK_SECRET'] ?? 'dev-payment-webhook-secret-min-32-chars',
    artifactsDir: process.env['ARTIFACTS_DIR'] ?? './storage',
    workerHeartbeatIntervalSec: readInt('WORKER_HEARTBEAT_INTERVAL_SEC', 15),
    workerOfflineThresholdSec: readInt('WORKER_OFFLINE_THRESHOLD_SEC', 45),
    maxMissedHeartbeats: readInt('MAX_MISSED_HEARTBEATS', 3),
  };
}
