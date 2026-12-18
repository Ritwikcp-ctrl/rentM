import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import {
  LedgerAccountType,
  LedgerEntryDirection,
  TransactionStatus,
  TransactionType,
  prisma,
} from '@compute/db';
import type { WalletSummaryDto } from '@compute/shared-types';
import { depositSchema } from '@compute/validation';
import type { AppConfig } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseWithSchema } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';

function toWalletDto(wallet: {
  id: string;
  currency: string;
  availableCents: bigint;
  heldCents: bigint;
}): WalletSummaryDto {
  return {
    id: wallet.id,
    currency: wallet.currency,
    availableCents: wallet.availableCents.toString(),
    heldCents: wallet.heldCents.toString(),
  };
}

export function createBillingRouter(config: AppConfig): Router {
  const router = Router();
  router.use(requireAuth(config));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const userId = req.authUser?.userId;
      if (!userId) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }

      const wallet = await prisma.wallet.findUnique({ where: { userId } });
      if (!wallet) {
        throw new AppError(404, 'NOT_FOUND', 'Wallet not found');
      }

      res.status(200).json({ data: toWalletDto(wallet) });
    }),
  );

  router.post(
    '/deposit',
    asyncHandler(async (req, res) => {
      const userId = req.authUser?.userId;
      if (!userId) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }

      const input = parseWithSchema(depositSchema, req.body);
      const amountCents = BigInt(input.amountCents);

      const result = await prisma.$transaction(async (db) => {
        const wallet = await db.wallet.findUnique({ where: { userId } });
        if (!wallet) {
          throw new AppError(404, 'NOT_FOUND', 'Wallet not found');
        }

        // Idempotent replay protection
        const existingTx = await db.transaction.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existingTx) {
          if (existingTx.walletId !== wallet.id) {
            throw new AppError(409, 'CONFLICT', 'Idempotency key belongs to another wallet');
          }
          return { wallet, transaction: existingTx };
        }

        const updatedWallet = await db.wallet.update({
          where: { id: wallet.id },
          data: {
            availableCents: { increment: amountCents },
          },
        });

        const entryGroupId = randomUUID();
        const transaction = await db.transaction.create({
          data: {
            walletId: updatedWallet.id,
            type: TransactionType.DEPOSIT,
            status: TransactionStatus.COMPLETED,
            amountCents,
            balanceAfterCents: updatedWallet.availableCents,
            idempotencyKey: input.idempotencyKey,
            description: input.description ?? 'Account wallet deposit',
            ledgerEntries: {
              createMany: {
                data: [
                  {
                    walletId: updatedWallet.id,
                    accountType: LedgerAccountType.EXTERNAL_CLEARING,
                    direction: LedgerEntryDirection.DEBIT,
                    amountCents,
                    entryGroupId,
                  },
                  {
                    walletId: updatedWallet.id,
                    accountType: LedgerAccountType.CONSUMER_AVAILABLE,
                    direction: LedgerEntryDirection.CREDIT,
                    amountCents,
                    entryGroupId,
                  },
                ],
              },
            },
          },
        });

        return { wallet: updatedWallet, transaction };
      });

      res.status(200).json({
        data: {
          wallet: toWalletDto(result.wallet),
          transactionId: result.transaction.id,
        },
      });
    }),
  );

  router.get(
    '/transactions',
    asyncHandler(async (req, res) => {
      const userId = req.authUser?.userId;
      if (!userId) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }

      const wallet = await prisma.wallet.findUnique({ where: { userId } });
      if (!wallet) {
        throw new AppError(404, 'NOT_FOUND', 'Wallet not found');
      }

      const transactions = await prisma.transaction.findMany({
        where: { walletId: wallet.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      res.status(200).json({
        data: transactions.map((tx) => ({
          id: tx.id,
          type: tx.type,
          status: tx.status,
          amountCents: tx.amountCents.toString(),
          balanceAfterCents: tx.balanceAfterCents.toString(),
          description: tx.description,
          jobId: tx.jobId,
          createdAt: tx.createdAt.toISOString(),
        })),
      });
    }),
  );

  return router;
}
