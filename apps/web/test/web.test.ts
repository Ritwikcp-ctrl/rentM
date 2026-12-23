import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ApiClientError,
  createPaymentCheckout,
  listDiskOffers,
  listOffers,
  loginAccount,
} from '../src/lib/api-client.js';
import {
  formatBytes,
  formatCents,
  formatRamMb,
  formatTimestamp,
  parseCommandLine,
} from '../src/lib/format.js';

describe('@compute/web utilities and API client', () => {
  it('formats monetary cents, RAM MB, and timestamps cleanly', () => {
    assert.equal(formatCents(250), '$2.50');
    assert.equal(formatCents('1000'), '$10.00');
    assert.equal(formatCents('not-a-number'), '$0.00');

    assert.equal(formatRamMb(512), '512 MB');
    assert.equal(formatRamMb(8192), '8 GB');
    assert.equal(formatRamMb(1536), '1.5 GB');

    assert.equal(formatBytes('1073741824'), '1.00 GB');
    assert.equal(formatBytes(1024 * 1024), '1.0 MB');
    assert.equal(formatBytes(512), '512 B');

    assert.equal(formatTimestamp(null), '—');
    assert.equal(formatTimestamp('invalid-date'), '—');

    assert.deepEqual(parseCommandLine('node -e "console.log(\'hello compute\')"'), [
      'node',
      '-e',
      "console.log('hello compute')",
    ]);
    assert.deepEqual(parseCommandLine("python3 -c 'print(1 + 2)'"), [
      'python3',
      '-c',
      'print(1 + 2)',
    ]);
  });

  it('builds offer query strings and surfaces structured ApiClientError', async () => {
    const originalFetch = globalThis.fetch;
    let capturedUrl = '';

    globalThis.fetch = (async (input: string | URL | Request) => {
      capturedUrl = typeof input === 'string' ? input : input.toString();
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const offers = await listOffers(
        { minCpuCores: 4, maxPricePerHourCents: 500 },
        'http://127.0.0.1:4000',
      );
      assert.deepEqual(offers, []);
      assert.equal(
        capturedUrl,
        'http://127.0.0.1:4000/api/v1/offers?minCpuCores=4&maxPricePerHourCents=500',
      );

      const diskOffers = await listDiskOffers(
        { minDiskGb: 10, maxPricePerHourCents: 100 },
        'http://127.0.0.1:4000',
      );
      assert.deepEqual(diskOffers, []);
      assert.equal(
        capturedUrl,
        'http://127.0.0.1:4000/api/v1/disk/offers?minDiskGb=10&maxPricePerHourCents=100',
      );

      globalThis.fetch = (async (input: string | URL | Request) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        return new Response(
          JSON.stringify({
            data: {
              checkoutId: 'stripe_chk_123',
              provider: 'STRIPE',
              amountCents: 2000,
              checkoutUrl: 'https://checkout.stripe.com/pay/stripe_chk_123',
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch;

      const checkout = await createPaymentCheckout(
        'jwt-token',
        { provider: 'STRIPE', amountCents: 2000, idempotencyKey: 'web-chk-123456' },
        'http://127.0.0.1:4000',
      );
      assert.equal(checkout.provider, 'STRIPE');
      assert.equal(capturedUrl, 'http://127.0.0.1:4000/api/v1/wallet/checkout');

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' },
          }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch;

      await assert.rejects(
        () =>
          loginAccount(
            { email: 'bad@example.test', password: 'wrong' },
            'http://127.0.0.1:4000',
          ),
        (err: unknown) =>
          err instanceof ApiClientError &&
          err.status === 401 &&
          err.code === 'UNAUTHORIZED' &&
          err.message === 'Invalid email or password',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
