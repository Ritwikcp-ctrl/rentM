import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { RoleName } from '@compute/shared-types';
import { AppError } from './errors.js';

const scryptAsync = promisify(scrypt);

export interface AccessTokenClaims {
  sub: string;
  role: RoleName;
  type: 'access';
}

export interface RefreshTokenClaims {
  sub: string;
  type: 'refresh';
}

/**
 * Hash a user password using per-user random salt and Node scrypt.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

/**
 * Verify a plaintext password against a stored scrypt hash in constant time.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) {
    return false;
  }
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(derived, expected);
}

/**
 * Produce a SHA-256 hex digest for API/device tokens stored in the database.
 */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Compare a candidate secret with a stored SHA-256 hex digest in constant time.
 */
export function verifySha256Secret(candidate: string, expectedHashHex: string): boolean {
  const candidateBuf = Buffer.from(sha256Hex(candidate), 'hex');
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (candidateBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(candidateBuf, expectedBuf);
}

/**
 * Generate a URL-safe random token for worker enrollment or device credentials.
 */
export function generateRandomToken(bytes = 32): string {
  return randomBytes(bytes).toString('hex');
}

export function signAccessToken(
  userId: string,
  role: RoleName,
  secret: string,
  ttl: string,
): string {
  const payload: AccessTokenClaims = { sub: userId, role, type: 'access' };
  const options: SignOptions = { expiresIn: ttl as NonNullable<SignOptions['expiresIn']> };
  return jwt.sign(payload, secret, options);
}

export function signRefreshToken(userId: string, secret: string, ttl: string): string {
  const payload: RefreshTokenClaims = { sub: userId, type: 'refresh' };
  const options: SignOptions = { expiresIn: ttl as NonNullable<SignOptions['expiresIn']> };
  return jwt.sign(payload, secret, options);
}

export function verifyAccessToken(token: string, secret: string): AccessTokenClaims {
  try {
    const decoded = jwt.verify(token, secret) as Partial<AccessTokenClaims>;
    if (decoded.type !== 'access' || !decoded.sub || !decoded.role) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid access token');
    }
    return decoded as AccessTokenClaims;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired access token');
  }
}

export function verifyRefreshToken(token: string, secret: string): RefreshTokenClaims {
  try {
    const decoded = jwt.verify(token, secret) as Partial<RefreshTokenClaims>;
    if (decoded.type !== 'refresh' || !decoded.sub) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid refresh token');
    }
    return decoded as RefreshTokenClaims;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired refresh token');
  }
}
