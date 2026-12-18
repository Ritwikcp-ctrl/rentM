import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as typeof globalThis & {
  __computePrisma?: PrismaClient;
};

/**
 * Create a configured PrismaClient instance for the Compute Network control plane.
 */
export function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: process.env['NODE_ENV'] === 'development' ? ['warn', 'error'] : ['error'],
  });
}

/**
 * Shared singleton PrismaClient instance. Cached on globalThis outside production
 * to prevent exhausting PostgreSQL connections during dev hot reloads.
 */
export const prisma: PrismaClient = globalForPrisma.__computePrisma ?? createPrismaClient();

if (process.env['NODE_ENV'] !== 'production') {
  globalForPrisma.__computePrisma = prisma;
}

/**
 * Gracefully close the shared Prisma database connection pool.
 */
export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}
