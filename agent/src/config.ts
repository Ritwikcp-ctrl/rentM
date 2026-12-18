import path from 'node:path';

export interface AgentConfig {
  apiBaseUrl: string;
  credentialsPath: string;
  workDir: string;
  heartbeatIntervalSec: number;
  pollIntervalSec: number;
  enrollmentToken?: string;
  agentVersion: string;
}

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function readCliFlag(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index >= 0 && index + 1 < argv.length) {
    const val = argv[index + 1];
    return val && val.length > 0 ? val : undefined;
  }
  return undefined;
}

/**
 * Load worker agent configuration from CLI flags and environment variables.
 */
export function loadAgentConfig(argv: string[] = process.argv.slice(2)): AgentConfig {
  const tokenFromCli = readCliFlag(argv, '--token');
  const tokenFromEnv = process.env['ENROLLMENT_TOKEN'];
  const enrollmentToken = tokenFromCli ?? (tokenFromEnv && tokenFromEnv.length > 0 ? tokenFromEnv : undefined);

  const apiUrlFromCli = readCliFlag(argv, '--api-url');
  const credsFromCli = readCliFlag(argv, '--credentials');

  return {
    apiBaseUrl: apiUrlFromCli ?? process.env['API_BASE_URL'] ?? 'http://127.0.0.1:4000',
    credentialsPath: path.resolve(
      credsFromCli ?? process.env['CREDENTIALS_PATH'] ?? './credentials.json',
    ),
    workDir: path.resolve(process.env['AGENT_WORK_DIR'] ?? '/tmp/compute-agent-jobs'),
    heartbeatIntervalSec: readInt('WORKER_HEARTBEAT_INTERVAL_SEC', 15),
    pollIntervalSec: readInt('AGENT_POLL_INTERVAL_SEC', 5),
    agentVersion: '0.1.0',
    ...(enrollmentToken !== undefined ? { enrollmentToken } : {}),
  };
}
