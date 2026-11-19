import { describe, expect, it, vi } from 'vitest';
import { MachineIdentity, PlatformClient } from '@zznote/platform';
import { AccountService } from '../src/main/account-service';

async function setup(signedIn = true, available = true) {
  const routes: string[] = [];
  const service = new AccountService({
    identity: new MachineIdentity(async () => '1234567890abcdef1234567890abcdef'),
    loadLicense: () => null,
    saveLicense: () => {},
    saveSession: () => {},
    loadSession: () =>
      signedIn ? { token: 'main-only-token', email: 'a@b.com', expiresAt: '' } : null,
    licenseContext: {
      product: 'zznote',
      publicKey: 'missing',
      issuer: 'test',
      environment: 'test',
    },
    createClient: (token) =>
      new PlatformClient({
        product: 'zznote',
        baseUrl: 'https://example.test',
        appVersion: 'test',
        token,
        fetchImpl: vi.fn(async (url, init) => {
          const route = new URL(url).pathname.split('/').pop()!;
          routes.push(route);
          if (route !== 'catalog')
            expect(new Headers(init.headers).get('Authorization')).toBe('Bearer main-only-token');
          const result =
            route === 'catalog'
              ? {
                  paymentMode: 'prod',
                  paymentAvailable: available,
                  products: { ai10: { name: 'AI', amountMicros: 10_000_000 } },
                }
              : route === 'checkout'
                ? { orderId: 'o1', checkoutUrl: 'https://checkout.waffo.ai/pay' }
                : route === 'ledger'
                  ? { items: [] }
                  : {
                      wallet: {
                        availableMicros: 1,
                        reservedMicros: 0,
                        rechargedMicros: 1,
                        spentMicros: 0,
                      },
                    };
          return new Response(JSON.stringify(result));
        }),
      }),
  });
  await service.init();
  return { service, routes };
}
describe('PLT-06 account boundary', () => {
  it('guards wallet, ledger and topup before network when logged out', async () => {
    const { service, routes } = await setup(false);
    await expect(service.wallet()).rejects.toThrow('登录');
    await expect(service.ledger()).rejects.toThrow('登录');
    await expect(service.createOrder('ai10')).rejects.toThrow('登录');
    expect(routes).toEqual([]);
  });
  it('revalidates catalog availability before checkout', async () => {
    const { service, routes } = await setup(true, false);
    await expect(service.createOrder('ai10')).rejects.toThrow('暂未开放');
    expect(routes).toEqual(['catalog']);
  });
  it('uses same private account session for wallet, ledger, checkout and hosted AI', async () => {
    const { service, routes } = await setup();
    await service.wallet();
    await service.ledger();
    await service.createOrder('ai10');
    expect(routes).toEqual(['account', 'ledger', 'catalog', 'checkout']);
    expect(service.hostedToken()).toBe('main-only-token');
    expect(JSON.stringify(service.current())).not.toContain('main-only-token');
    await service.logout();
    expect(service.hostedToken()).toBeUndefined();
  });
});
