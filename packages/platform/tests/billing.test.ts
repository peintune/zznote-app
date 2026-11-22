import { describe, expect, it } from 'vitest';
import { PlatformClient } from '../src/client';

function client(payload: unknown, requests: string[] = []) {
  return new PlatformClient({
    product: 'zznote',
    baseUrl: 'https://example.test/platform',
    appVersion: 'test',
    token: 'private-session',
    fetchImpl: async (url, init) => {
      requests.push(`${init.method} ${url}`);
      expect(init.redirect).toBe('error');
      return new Response(JSON.stringify(payload));
    },
  });
}

describe('PLT-06 billing transport', () => {
  it('reads live ai10 offer without borrowing Pro or inventing a price', async () => {
    const requests: string[] = [];
    const result = await client(
      {
        paymentMode: 'test',
        paymentAvailable: true,
        products: {
          pro: { name: 'Pro', amountMicros: 59_000_000 },
          ai10: { name: 'AI 充值', amountMicros: 10_000_000 },
        },
      },
      requests,
    ).billingCatalog();
    expect(result).toEqual({
      mode: 'test',
      available: true,
      offers: [{ sku: 'ai10', name: 'AI 充值', amountMicros: 10_000_000 }],
    });
    expect(requests).toEqual(['GET https://example.test/platform/zznote/catalog']);
  });
  it('empty/unavailable catalog never produces a fallback offer', async () => {
    expect(
      (
        await client({
          paymentMode: 'prod',
          paymentAvailable: false,
          products: {},
        }).billingCatalog()
      ).offers,
    ).toEqual([]);
  });
  it('rejects malformed wallet rather than showing a fabricated zero', async () => {
    await expect(client({ wallet: { availableMicros: 'oops' } }).wallet()).rejects.toThrow();
    await expect(
      client({
        wallet: { availableMicros: 0, reservedMicros: 0, rechargedMicros: 1.2, spentMicros: 0 },
      }).wallet(),
    ).rejects.toThrow();
  });
  it('returns only validated wallet and ledger display fields', async () => {
    const wallet = {
      availableMicros: 9_000_000,
      reservedMicros: 1_000_000,
      rechargedMicros: 12_000_000,
      spentMicros: 2_000_000,
    };
    expect(await client({ wallet, token: 'never-return' }).wallet()).toEqual(wallet);
    expect(
      await client({
        items: [
          {
            kind: 'credit',
            amountMicros: 10_000_000,
            createdAt: 1_700_000_000_000,
            detail: { label: 'private prompt' },
          },
        ],
      }).ledger(),
    ).toEqual({
      items: [{ kind: 'credit', amountMicros: 10_000_000, createdAt: 1_700_000_000_000 }],
    });
  });
  it('rejects redirect and bounds every billing request', async () => {
    const c = new PlatformClient({
      product: 'zznote',
      baseUrl: 'https://example.test',
      appVersion: 'test',
      fetchImpl: async (_url, init) => {
        expect(init.redirect).toBe('error');
        expect(init.signal).toBeInstanceOf(AbortSignal);
        throw new Error('offline');
      },
    });
    await expect(c.billingCatalog()).rejects.toThrow('无法连接');
  });
});
