import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Resolve an artifact objectKey safely under the configured storage root.
 */
function resolveSafePath(artifactsDir: string, objectKey: string): string {
  const root = path.resolve(artifactsDir);
  const resolved = path.resolve(root, objectKey);
  if (!resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error('Invalid artifact storage path');
  }
  return resolved;
}

/**
 * Persist artifact bytes to local disk and return its size and SHA-256 hex digest.
 */
export async function saveArtifactBytes(
  artifactsDir: string,
  objectKey: string,
  bytes: Buffer,
): Promise<{ sizeBytes: bigint; sha256: string }> {
  const targetPath = resolveSafePath(artifactsDir, objectKey);
  await mkdir(path.dirname(targetPath), { recursive: true });
  await writeFile(targetPath, bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return {
    sizeBytes: BigInt(bytes.byteLength),
    sha256,
  };
}

/**
 * Read persisted artifact bytes from local disk.
 */
export async function readArtifactBytes(
  artifactsDir: string,
  objectKey: string,
): Promise<Buffer> {
  const targetPath = resolveSafePath(artifactsDir, objectKey);
  return readFile(targetPath);
}
