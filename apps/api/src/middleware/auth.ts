import type { RequestHandler } from 'express';
import { prisma } from '@compute/db';
import type { RoleName } from '@compute/shared-types';
import type { AppConfig } from '../config/env.js';
import { verifyAccessToken, verifySha256Secret } from '../lib/crypto.js';
import { AppError, asyncHandler } from '../lib/errors.js';

export interface AuthenticatedUser {
  userId: string;
  role: RoleName;
}

export interface AuthenticatedDevice {
  workerId: string;
  deviceId: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      authDevice?: AuthenticatedDevice;
    }
  }
}

/**
 * Require a valid Bearer JWT access token and attach `req.authUser`.
 */
export function requireAuth(config: AppConfig): RequestHandler {
  return (req, _res, next) => {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) {
      next(new AppError(401, 'UNAUTHORIZED', 'Missing Bearer authorization header'));
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    const claims = verifyAccessToken(token, config.jwtAccessSecret);
    req.authUser = {
      userId: claims.sub,
      role: claims.role,
    };
    next();
  };
}

/**
 * Require valid worker device credentials (`x-device-id`, `x-device-secret`) and attach `req.authDevice`.
 */
export const requireDeviceAuth: RequestHandler = asyncHandler(async (req, _res, next) => {
  const deviceId = req.header('x-device-id');
  const deviceSecret = req.header('x-device-secret');
  if (!deviceId || !deviceSecret) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing worker device credentials');
  }

  const credential = await prisma.deviceCredential.findUnique({
    where: { deviceId },
  });
  if (!credential || credential.revokedAt !== null) {
    throw new AppError(401, 'UNAUTHORIZED', 'Unknown or revoked worker device');
  }
  if (!verifySha256Secret(deviceSecret, credential.secretHash)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid worker device secret');
  }

  await prisma.deviceCredential.update({
    where: { id: credential.id },
    data: { lastUsedAt: new Date() },
  });

  req.authDevice = {
    workerId: credential.workerId,
    deviceId: credential.deviceId,
  };
  next();
});
