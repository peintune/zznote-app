import { afterEach, expect, it, vi } from 'vitest';
import { IpcContracts } from '@zznote/shared';
const wallet = { availableMicros: 1000000, reservedMicros: 0, rechargedMicros: 0, spentMicros: 0 };
const status = {
  enabled: true,
  pointsPerYuan: 100,
  dailyPoints: 100,
  checkedIn: false,
  date: '2026-11-19',
  awardedPoints: 0,
  wallet,
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
async function setup() {
  const credits = vi.fn(async () => ({ ok: true, data: status })),
    checkIn = vi.fn(async () => ({
      ok: true,
      data: { ...status, checkedIn: true, awardedPoints: 100 },
    }));
  vi.stubGlobal('window', { zz: { account: { credits, checkIn } } });
  const { useAccountStore } = await import('../src/renderer/stores/account');
  const account = useAccountStore();
  account.status.value = {
    pro: false,
    available: true,
    error: '',
    signedIn: true,
    email: 'a@example.com',
    problem: null,
  };
  const { useCreditsStore } = await import('../src/renderer/stores/credits');
  return { store: useCreditsStore(), account, credits, checkIn };
}
it('PLT-07 sends no client-controlled amount/date and publishes only server reward', async () => {
  const { store, checkIn } = await setup();
  await store.checkIn();
  expect(checkIn).toHaveBeenCalledWith({});
  expect(store.notice.value).toBe(100);
  expect(store.data.value?.checkedIn).toBe(true);
  expect(
    IpcContracts['account.checkIn'].input.safeParse({ amount: 999999, date: '2099-01-01' }).success,
  ).toBe(false);
});
it('PLT-07 discards an old-account credit response and stops displaying wallet on logout', async () => {
  const { store, account, credits } = await setup();
  let finish!: (value: { ok: true; data: typeof status }) => void;
  credits.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const request = store.refresh();
  account.status.value = { ...account.status.value, signedIn: false, email: '' };
  finish({ ok: true, data: status });
  await request;
  expect(store.data.value).toBeNull();
  expect(store.notice.value).toBe(0);
});
it('PLT-09 queues the requested check-in after login wallet refresh', async () => {
  const { store, credits, checkIn } = await setup();
  let finish!: (value: { ok: true; data: typeof status }) => void;
  credits.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const refresh = store.refresh();
  const claim = store.checkIn();
  expect(checkIn).not.toHaveBeenCalled();
  finish({ ok: true, data: status });
  await refresh;
  expect(await claim).toBe(true);
  expect(checkIn).toHaveBeenCalledTimes(1);
  expect(store.notice.value).toBe(100);
});
