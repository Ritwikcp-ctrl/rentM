import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { prisma } from '@compute/db';
import { loadConfig, type AppConfig } from './config/env.js';
import { asyncHandler, errorMiddleware } from './lib/errors.js';
import { createAuthRouter } from './modules/auth/auth.router.js';
import { createBillingRouter } from './modules/billing/billing.router.js';
import { createDiskSlicesRouter } from './modules/disk-slices/disk-slices.router.js';
import { createJobsRouter } from './modules/jobs/jobs.router.js';
import { createResourcesRouter } from './modules/resources/resources.router.js';
import { createWorkersRouter } from './modules/workers/workers.router.js';

/**
 * Construct and configure the Compute Network Express application.
 */
export function createApp(customConfig?: AppConfig): Express {
  const config = customConfig ?? loadConfig();
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: config.webUrl, credentials: true }));
  app.use(express.json({ limit: '8mb' }));

  app.get(
    '/health',
    asyncHandler(async (_req, res) => {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ data: { status: 'ok', database: 'connected' } });
    }),
  );

  app.use('/api/v1/auth', createAuthRouter(config));
  app.use('/api/v1/workers', createWorkersRouter(config));
  app.use('/api/v1/offers', createResourcesRouter(config));
  app.use('/api/v1/wallet', createBillingRouter(config));
  app.use('/api/v1/jobs', createJobsRouter(config));
  app.use('/api/v1/disk', createDiskSlicesRouter(config));

  app.use(errorMiddleware);

  return app;
}
