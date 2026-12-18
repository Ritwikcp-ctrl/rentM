import { Router } from 'express';
import { UserRole, prisma } from '@compute/db';
import type { AuthTokenResponseDto, AuthUserDto, RoleName } from '@compute/shared-types';
import { loginSchema, refreshTokenSchema, registerSchema } from '@compute/validation';
import type { AppConfig } from '../../config/env.js';
import {
  hashPassword,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
} from '../../lib/crypto.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseWithSchema } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';

function toAuthUserDto(user: {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  providerProfile: { id: string } | null;
  consumerProfile: { id: string } | null;
}): AuthUserDto {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role as RoleName,
    providerProfileId: user.providerProfile?.id ?? null,
    consumerProfileId: user.consumerProfile?.id ?? null,
  };
}

export function createAuthRouter(config: AppConfig): Router {
  const router = Router();

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const input = parseWithSchema(registerSchema, req.body);
      const email = input.email.toLowerCase();

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        throw new AppError(409, 'CONFLICT', 'Email is already registered');
      }

      const passwordHash = await hashPassword(input.password);
      const role = input.role === 'PROVIDER' ? UserRole.PROVIDER : UserRole.CONSUMER;

      const user = await prisma.user.create({
        data: {
          email,
          passwordHash,
          displayName: input.displayName,
          role,
          wallet: {
            create: {
              currency: 'USD',
              availableCents: 0n,
              heldCents: 0n,
            },
          },
          ...(role === UserRole.PROVIDER
            ? {
                providerProfile: {
                  create: {
                    ...(input.organizationName !== undefined
                      ? { organizationName: input.organizationName }
                      : {}),
                  },
                },
              }
            : {
                consumerProfile: {
                  create: {
                    ...(input.organizationName !== undefined
                      ? { organizationName: input.organizationName }
                      : {}),
                  },
                },
              }),
        },
        include: {
          providerProfile: { select: { id: true } },
          consumerProfile: { select: { id: true } },
        },
      });

      const userDto = toAuthUserDto(user);
      const data: AuthTokenResponseDto = {
        accessToken: signAccessToken(user.id, userDto.role, config.jwtAccessSecret, config.jwtAccessTtl),
        refreshToken: signRefreshToken(user.id, config.jwtRefreshSecret, config.jwtRefreshTtl),
        user: userDto,
      };
      res.status(201).json({ data });
    }),
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const input = parseWithSchema(loginSchema, req.body);
      const email = input.email.toLowerCase();

      const user = await prisma.user.findUnique({
        where: { email },
        include: {
          providerProfile: { select: { id: true } },
          consumerProfile: { select: { id: true } },
        },
      });
      if (!user || !user.isActive) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      const valid = await verifyPassword(input.password, user.passwordHash);
      if (!valid) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }

      const userDto = toAuthUserDto(user);
      const data: AuthTokenResponseDto = {
        accessToken: signAccessToken(user.id, userDto.role, config.jwtAccessSecret, config.jwtAccessTtl),
        refreshToken: signRefreshToken(user.id, config.jwtRefreshSecret, config.jwtRefreshTtl),
        user: userDto,
      };
      res.status(200).json({ data });
    }),
  );

  router.post(
    '/refresh',
    asyncHandler(async (req, res) => {
      const input = parseWithSchema(refreshTokenSchema, req.body);
      const claims = verifyRefreshToken(input.refreshToken, config.jwtRefreshSecret);

      const user = await prisma.user.findUnique({
        where: { id: claims.sub },
        include: {
          providerProfile: { select: { id: true } },
          consumerProfile: { select: { id: true } },
        },
      });
      if (!user || !user.isActive) {
        throw new AppError(401, 'UNAUTHORIZED', 'Account is inactive or missing');
      }

      const userDto = toAuthUserDto(user);
      const data: AuthTokenResponseDto = {
        accessToken: signAccessToken(user.id, userDto.role, config.jwtAccessSecret, config.jwtAccessTtl),
        refreshToken: signRefreshToken(user.id, config.jwtRefreshSecret, config.jwtRefreshTtl),
        user: userDto,
      };
      res.status(200).json({ data });
    }),
  );

  router.get(
    '/me',
    requireAuth(config),
    asyncHandler(async (req, res) => {
      const userId = req.authUser?.userId;
      if (!userId) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const user = await prisma.user.findUnique({
        where: { id: userId },
        include: {
          providerProfile: { select: { id: true } },
          consumerProfile: { select: { id: true } },
        },
      });
      if (!user) {
        throw new AppError(404, 'NOT_FOUND', 'User not found');
      }
      res.status(200).json({ data: toAuthUserDto(user) });
    }),
  );

  return router;
}
