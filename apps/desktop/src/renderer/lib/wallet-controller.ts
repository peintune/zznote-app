// ported from pasteguana/ui/account.js @8252ba8
import type { BillingCatalog, BillingLedger, Wallet } from '@zznote/shared';
import { ref } from 'vue';
import { errorText } from './ipc';

interface WalletDeps {
  identity: () => string;
  now: () => number;
  catalog: () => Promise<BillingCatalog>;
  wallet: () => Promise<Wallet>;
  ledger: () => Promise<BillingLedger>;
  checkout: () => Promise<{ orderId: string; checkoutUrl: string }>;
  open: (url: string) => Promise<void>;
}
interface Pending {
  orderId: string;
  checkoutUrl: string;
  before: number;
  amount: number;
  at: number;
}

/** 页面内的钱包状态：账号代次守卫 + 只读轮询，下单从不自动重试。 */
export function createWalletController(deps: WalletDeps) {
  const catalog = ref<BillingCatalog | null>(null);
  const wallet = ref<Wallet | null>(null);
  const ledger = ref<BillingLedger['items']>([]);
  const ledgerOpen = ref(false);
  const error = ref('');
  const stale = ref(false);
  const refreshing = ref(false);
  const busy = ref(false);
  const phase = ref<'idle' | 'waiting' | 'unconfirmed' | 'confirmed'>('idle');
  const pending = ref<Pending | null>(null);
  let generation = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clearTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  function reset() {
    generation++;
    clearTimer();
    catalog.value = null;
    wallet.value = null;
    ledger.value = [];
    ledgerOpen.value = false;
    error.value = '';
    stale.value = false;
    pending.value = null;
    phase.value = 'idle';
    busy.value = false;
    refreshing.value = false;
  }
  const valid = (g: number, user: string) =>
    !disposed && generation === g && deps.identity() === user;
  function schedule() {
    clearTimer();
    if (!pending.value || phase.value !== 'waiting' || disposed) return;
    const remaining = 120_000 - (deps.now() - pending.value.at);
    if (remaining <= 0) {
      phase.value = 'unconfirmed';
      return;
    }
    timer = setTimeout(
      async () => {
        await refresh();
        schedule();
      },
      Math.min(4000, remaining),
    );
  }
  async function refresh() {
    if (disposed || refreshing.value) return;
    const g = generation,
      user = deps.identity();
    refreshing.value = true;
    error.value = '';
    try {
      // 钱包刷新不依赖目录在线；目录失败不能阻断支付后的到账确认。
      const [catalogResult, walletResult] = await Promise.allSettled([
        deps.catalog(),
        user ? deps.wallet() : Promise.resolve(null),
      ]);
      if (!valid(g, user)) return;
      if (catalogResult.status === 'fulfilled') catalog.value = catalogResult.value;
      else {
        catalog.value = null;
        error.value = errorText(catalogResult.reason);
      }
      if (walletResult.status === 'fulfilled') {
        wallet.value = walletResult.value;
        stale.value = false;
        const p = pending.value;
        if (p && wallet.value && wallet.value.rechargedMicros - p.before >= p.amount) {
          phase.value = 'confirmed';
          pending.value = null;
          clearTimer();
        }
      } else {
        stale.value = true;
        error.value = errorText(walletResult.reason);
      }
      if (ledgerOpen.value && user) {
        const items = await deps.ledger();
        if (valid(g, user)) ledger.value = items.items;
      }
    } catch (caught) {
      if (valid(g, user)) error.value = errorText(caught);
    } finally {
      if (valid(g, user)) refreshing.value = false;
    }
  }
  async function purchase() {
    const offer = catalog.value?.offers[0],
      user = deps.identity();
    if (
      disposed ||
      busy.value ||
      refreshing.value ||
      pending.value ||
      !user ||
      !wallet.value ||
      stale.value ||
      !catalog.value?.available ||
      !offer
    )
      return;
    const g = generation;
    busy.value = true;
    error.value = '';
    try {
      const before = wallet.value.rechargedMicros;
      const order = await deps.checkout();
      if (!valid(g, user)) return;
      pending.value = { ...order, before, amount: offer.amountMicros, at: deps.now() };
      phase.value = 'waiting';
      schedule();
      await deps.open(order.checkoutUrl);
    } catch (caught) {
      if (valid(g, user)) error.value = errorText(caught);
    } finally {
      if (valid(g, user)) busy.value = false;
    }
  }
  async function reopen() {
    if (!pending.value || busy.value || disposed) return;
    const g = generation,
      user = deps.identity();
    busy.value = true;
    error.value = '';
    try {
      await deps.open(pending.value.checkoutUrl);
    } catch (caught) {
      if (valid(g, user)) error.value = errorText(caught);
    } finally {
      if (valid(g, user)) busy.value = false;
    }
  }
  async function toggleLedger() {
    if (refreshing.value || busy.value) return;
    ledgerOpen.value = !ledgerOpen.value;
    if (ledgerOpen.value) await refresh();
  }
  function stopWaiting() {
    clearTimer();
    pending.value = null;
    phase.value = 'idle';
  }
  function dispose() {
    disposed = true;
    generation++;
    clearTimer();
  }
  return {
    catalog,
    wallet,
    ledger,
    ledgerOpen,
    error,
    stale,
    refreshing,
    busy,
    phase,
    pending,
    refresh,
    purchase,
    reopen,
    toggleLedger,
    stopWaiting,
    reset,
    dispose,
  };
}
