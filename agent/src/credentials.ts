import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface DeviceCredentials {
  workerId: string;
  deviceId: string;
  deviceSecret: string;
}

/**
 * Load saved worker credentials from disk, or return null if not yet enrolled.
 */
export async function loadCredentials(filePath: string): Promise<DeviceCredentials | null> {
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DeviceCredentials>;
    if (!parsed.workerId || !parsed.deviceId || !parsed.deviceSecret) {
      throw new Error('Malformed credentials file');
    }
    return {
      workerId: parsed.workerId,
      deviceId: parsed.deviceId,
      deviceSecret: parsed.deviceSecret,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

/**
 * Persist device credentials locally with strict 0600 permissions.
 */
export async function saveCredentials(
  filePath: string,
  credentials: DeviceCredentials,
): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(credentials, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(filePath, 0o600);
}
