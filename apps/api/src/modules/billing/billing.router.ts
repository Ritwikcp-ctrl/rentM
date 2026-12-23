import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import {
  LedgerAccountType,
  LedgerEntryDirection,
  TransactionStatus,
  TransactionType,
  prisma,
} from '@compute/db';
import type { WalletSummaryDto } from '@compute/shared-types';
import {
  createPaymentCheckoutSchema,
  depositSchema,
  paymentWebhookSchema,
} from '@compute/validation';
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

export function signPaymentWebhookPayload(rawPayload: string, secret: string): string {
  return createHmac('sha256', secret).update(rawPayload).digest('hex');
}

function verifyPaymentSignature(rawPayload: string, signatureHex: string, secret: string): boolean {
  const expected = Buffer.from(signPaymentWebhookPayload(rawPayload, secret), 'hex');
  const provided = Buffer.from(signatureHex, 'hex');
  if (expected.length !== provided.length) {
    return false;
  }
  return timingSafeEqual(expected, provided);
}

async function creditWalletDeposit(params: {
  userId: string;
  amountCents: bigint;
  idempotencyKey: string;
  description: string;
  referenceId?: string;
}) {
  return prisma.$transaction(async (db) => {
    const wallet = await db.wallet.findUnique({ where: { userId: params.userId } });
    if (!wallet) {
      throw new AppError(404, 'NOT_FOUND', 'Wallet not found');
    }

    const existingTx = await db.transaction.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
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
        availableCents: { increment: params.amountCents },
      },
    });

    const entryGroupId = randomUUID();
    const transaction = await db.transaction.create({
      data: {
        walletId: updatedWallet.id,
        type: TransactionType.DEPOSIT,
        status: TransactionStatus.COMPLETED,
        amountCents: params.amountCents,
        balanceAfterCents: updatedWallet.availableCents,
        idempotencyKey: params.idempotencyKey,
        ...(params.referenceId !== undefined ? { referenceId: params.referenceId } : {}),
        description: params.description,
        ledgerEntries: {
          createMany: {
            data: [
              {
                walletId: updatedWallet.id,
                accountType: LedgerAccountType.EXTERNAL_CLEARING,
                direction: LedgerEntryDirection.DEBIT,
                amountCents: params.amountCents,
                entryGroupId,
              },
              {
                walletId: updatedWallet.id,
                accountType: LedgerAccountType.CONSUMER_AVAILABLE,
                direction: LedgerEntryDirection.CREDIT,
                amountCents: params.amountCents,
                entryGroupId,
              },
            ],
          },
        },
      },
    });

    return { wallet: updatedWallet, transaction };
  });
}

export function createBillingRouter(config: AppConfig): Router {
  const router = Router();

  // Signed webhook endpoint for Stripe/Razorpay prepaid credit confirmation.
  router.post(
    '/webhook',
    asyncHandler(async (req, res) => {
      const signature = req.header('x-payment-signature');
      if (!signature) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing x-payment-signature header');
      }
      const input = parseWithSchema(paymentWebhookSchema, req.body);
      const canonical = JSON.stringify(input);
      if (!verifyPaymentSignature(canonical, signature, config.paymentWebhookSecret)) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid payment webhook signature');
      }

      if (input.status === 'failed') {
        res.status(200).json({ data: { ignored: true, status: 'failed' } });
        return;
      }

      const result = await creditWalletDeposit({
        userId: input.userId,
        amountCents: BigInt(input.amountCents),
        idempotencyKey: `${input.provider.toLowerCase()}-${input.eventId}`,
        referenceId: input.eventId,
        description: `${input.provider} prepaid credit deposit`,
      });

      res.status(200).json({
        data: {
          wallet: toWalletDto(result.wallet),
          transactionId: result.transaction.id,
        },
      });
    }),
  );

  router.use(requireAuth(config));

  router.post(
    '/checkout',
    asyncHandler(async (req, res) => {
      const userId = req.authUser?.userId;
      if (!userId) {
        throw new AppError(401, 'UNAUTHORIZED', 'Not authenticated');
      }
      const input = parseWithSchema(createPaymentCheckoutSchema, req.body);
      const checkoutId = `${input.provider.toLowerCase()}_chk_${randomUUID().slice(0, 12)}`;
      const checkoutUrl =
        input.provider === 'STRIPE'
          ? `https://checkout.stripe.com/pay/${checkoutId}`
          : `https://api.razorpay.com/v1/checkout/${checkoutId}`;

      res.status(201).json({
        data: {
          checkoutId,
          provider: input.provider,
          amountCents: input.amountCents,
          checkoutUrl,
        },
      });
    }),
  );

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
      const result = await creditWalletDeposit({
        userId,
        amountCents: BigInt(input.amountCents),
        idempotencyKey: input.idempotencyKey,
        description: input.description ?? 'Account wallet deposit',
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
