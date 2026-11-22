import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWalletController } from '../src/renderer/lib/wallet-controller';

function setup() {
  let identity = 'a@example.com';
  const wallet = {
    availableMicros: 10_000_000,
    rechargedMicros: 10_000_000,
    reservedMicros: 0,
    spentMicros: 0,
  };
  const deps = {
    identity: () => identity,
    now: () => Date.now(),
    catalog: vi.fn(async () => ({
      mode: 'prod' as const,
      available: true,
      offers: [{ sku: 'ai10' as const, name: 'AI', amountMicros: 10_000_000 }],
    })),
    wallet: vi.fn(async () => ({ ...wallet })),
    ledger: vi.fn(async () => ({ items: [] })),
    checkout: vi.fn(async () => ({ orderId: 'o1', checkoutUrl: 'https://checkout.waffo.ai/pay' })),
    open: vi.fn(async () => undefined),
  };
  const c = createWalletController(deps);
  return {
    c,
    deps,
    wallet,
    change: (value: string) => {
      identity = value;
      c.reset();
    },
  };
}
afterEach(() => vi.useRealTimers());
describe('PLT-06 wallet state', () => {
  it('never checks out while signed out or catalog disabled', async () => {
    const { c, deps, change } = setup();
    change('');
    await c.refresh();
    await c.purchase();
    expect(deps.checkout).not.toHaveBeenCalled();
    change('a');
    deps.catalog.mockResolvedValue({ mode: 'prod', available: false, offers: [] });
    await c.refresh();
    await c.purchase();
    expect(deps.checkout).not.toHaveBeenCalled();
  });
  it('opens checkout once, polls until recharge rather than available-balance changes', async () => {
    vi.useFakeTimers();
    const { c, deps, wallet } = setup();
    await c.refresh();
    await Promise.all([c.purchase(), c.purchase()]);
    expect(deps.checkout).toHaveBeenCalledTimes(1);
    expect(c.phase.value).toBe('waiting');
    wallet.availableMicros += 10_000_000;
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.phase.value).toBe('waiting');
    wallet.rechargedMicros += 10_000_000;
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.phase.value).toBe('confirmed');
    const n = deps.wallet.mock.calls.length;
    await vi.advanceTimersByTimeAsync(8000);
    expect(deps.wallet).toHaveBeenCalledTimes(n);
    c.dispose();
  });
  it('times out without a false success; manual refresh still detects recharge', async () => {
    vi.useFakeTimers();
    const { c, wallet } = setup();
    await c.refresh();
    await c.purchase();
    await vi.advanceTimersByTimeAsync(120_001);
    expect(c.phase.value).toBe('unconfirmed');
    wallet.rechargedMicros += 10_000_000;
    await c.refresh();
    expect(c.phase.value).toBe('confirmed');
    c.dispose();
  });
  it('browser opening failure retains order for retry without another checkout', async () => {
    const { c, deps } = setup();
    await c.refresh();
    deps.open.mockRejectedValueOnce(new Error('browser unavailable'));
    await c.purchase();
    expect(c.error.value).toBeTruthy();
    expect(c.pending.value?.orderId).toBe('o1');
    await c.reopen();
    expect(deps.checkout).toHaveBeenCalledTimes(1);
    c.dispose();
  });
  it('ignores old-account wallet, ledger and errors after logout', async () => {
    const { c, deps, change } = setup();
    let resolve!: (value: Awaited<ReturnType<typeof deps.wallet>>) => void;
    deps.wallet.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const request = c.refresh();
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    change('b');
    resolve({ availableMicros: 99, reservedMicros: 0, spentMicros: 0, rechargedMicros: 99 });
    await request;
    expect(c.wallet.value).toBeNull();
    expect(c.error.value).toBe('');
    expect(c.pending.value).toBeNull();
    c.dispose();
  });
  it('retains stale wallet on network failure and stops polling on dispose', async () => {
    vi.useFakeTimers();
    const { c, deps } = setup();
    await c.refresh();
    await c.purchase();
    deps.wallet.mockRejectedValue(new Error('offline'));
    await c.refresh();
    expect(c.wallet.value?.availableMicros).toBe(10_000_000);
    expect(c.stale.value).toBe(true);
    c.dispose();
    const n = deps.wallet.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(deps.wallet).toHaveBeenCalledTimes(n);
  });
});

it('PLT-06 drops late checkout and ledger responses when the account changes', async () => {
  const { c, deps, change } = setup();
  await c.refresh();
  let finishCheckout!: (order: { orderId: string; checkoutUrl: string }) => void;
  deps.checkout.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishCheckout = resolve;
      }),
  );
  const checkout = c.purchase();
  change('b');
  finishCheckout({ orderId: 'old-account-order', checkoutUrl: 'https://checkout.waffo.ai/pay' });
  await checkout;
  expect(deps.open).not.toHaveBeenCalled();
  expect(c.pending.value).toBeNull();
  await c.refresh();
  let finishLedger!: (value: { items: never[] }) => void;
  deps.ledger.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishLedger = resolve;
      }),
  );
  const request = c.toggleLedger();
  await vi.waitFor(() => expect(finishLedger).toBeTypeOf('function'));
  change('c');
  finishLedger({ items: [] });
  await request;
  expect(c.ledgerOpen.value).toBe(false);
  expect(c.error.value).toBe('');
  c.dispose();
});
