import path from 'node:path';

export interface AgentConfig {
  apiBaseUrl: string;
  credentialsPath: string;
  workDir: string;
  diskSlicesDir: string;
  heartbeatIntervalSec: number;
  pollIntervalSec: number;
  enrollmentToken?: string;
  agentVersion: string;
  wgInterface: string;
  wgTunnelIp?: string;
  wgPublicKey?: string;
  sftpBindHost: string;
  sftpPortBase: number;
  executionMode: 'auto' | 'gvisor' | 'local';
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
  const enrollmentToken =
    tokenFromCli ?? (tokenFromEnv && tokenFromEnv.length > 0 ? tokenFromEnv : undefined);

  const apiUrlFromCli = readCliFlag(argv, '--api-url');
  const credsFromCli = readCliFlag(argv, '--credentials');
  const wgTunnelIp = process.env['WG_TUNNEL_IP'];
  const wgPublicKey = process.env['WG_PUBLIC_KEY'];

  const rawMode = process.env['AGENT_EXECUTION_MODE'];
  const executionMode: 'auto' | 'gvisor' | 'local' =
    rawMode === 'gvisor' || rawMode === 'local' ? rawMode : 'auto';

  return {
    apiBaseUrl: apiUrlFromCli ?? process.env['API_BASE_URL'] ?? 'http://127.0.0.1:4000',
    credentialsPath: path.resolve(
      credsFromCli ?? process.env['CREDENTIALS_PATH'] ?? './credentials.json',
    ),
    workDir: path.resolve(process.env['AGENT_WORK_DIR'] ?? '/tmp/compute-agent-jobs'),
    diskSlicesDir: path.resolve(process.env['AGENT_DISK_SLICES_DIR'] ?? '/tmp/compute-agent-slices'),
    heartbeatIntervalSec: readInt('WORKER_HEARTBEAT_INTERVAL_SEC', 15),
    pollIntervalSec: readInt('AGENT_POLL_INTERVAL_SEC', 5),
    agentVersion: '0.1.0',
    wgInterface: process.env['WG_INTERFACE'] ?? 'wg0',
    sftpBindHost: process.env['SFTP_BIND_HOST'] ?? wgTunnelIp ?? '127.0.0.1',
    sftpPortBase: readInt('SFTP_PORT_BASE', 22200),
    executionMode,
    ...(enrollmentToken !== undefined ? { enrollmentToken } : {}),
    ...(wgTunnelIp ? { wgTunnelIp } : {}),
    ...(wgPublicKey ? { wgPublicKey } : {}),
  };
}
