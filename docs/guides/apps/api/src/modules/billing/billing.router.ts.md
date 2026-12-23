# `apps/api/src/modules/billing/billing.router.ts` Guide

**File:** [`apps/api/src/modules/billing/billing.router.ts`](../../../../../../../apps/api/src/modules/billing/billing.router.ts)

## Purpose
Implements prepaid credit wallets, double-entry deposit ledger entries, and Stripe/Razorpay checkout + signed webhook confirmation under `/api/v1/wallet`.

## Endpoints
- `GET /api/v1/wallet`: Returns `availableCents` and `heldCents`.
- `POST /api/v1/wallet/deposit`: Idempotent dev/manual prepaid credit deposit into `CONSUMER_AVAILABLE`.
- `POST /api/v1/wallet/checkout`: Generates a Stripe or Razorpay hosted checkout reference (`STRIPE` / `RAZORPAY`, no crypto).
- `POST /api/v1/wallet/webhook`: Verifies HMAC-SHA256 `x-payment-signature` in constant time (`timingSafeEqual`) using `PAYMENT_WEBHOOK_SECRET` and idempotently credits the user's wallet.
- `GET /api/v1/wallet/transactions`: Lists recent wallet transactions.

## Further Learning (Docs & Video)
- **Stripe Webhooks Signature Verification Concepts**: https://docs.stripe.com/webhooks/signature
- **Razorpay Webhooks Verification Concepts**: https://razorpay.com/docs/webhooks/validate-test/
- **Node.js `crypto.createHmac` & `timingSafeEqual`**: https://nodejs.org/api/crypto.html#cryptotimingsafequala-b
- **Video Search — Stripe Webhooks & Idempotent Wallet Credits**: https://www.youtube.com/results?search_query=stripe+webhooks+signature+verification+nodejs
