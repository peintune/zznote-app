<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { t } from '../i18n/zh-CN';
import { unwrap } from '../lib/ipc';
import { createWalletController } from '../lib/wallet-controller';
import { useCreditsStore } from '../stores/credits';
import DailyCheckIn from './DailyCheckIn.vue';
import { useAccountStore } from '../stores/account';

defineProps<{ compact?: boolean }>();
const account = useAccountStore();
const credits = useCreditsStore();
const pointsPerYuan = computed(() => credits.data.value?.pointsPerYuan);
const format = (micros: number) =>
  pointsPerYuan.value
    ? t('creditsUnit', {
        points: new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 }).format(
          (micros * pointsPerYuan.value) / 1_000_000,
        ),
      })
    : money(micros);
async function refreshAll() {
  await Promise.all([state.refresh(), credits.refresh()]);
}

const money = (micros: number) =>
  new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(micros / 1_000_000);
const state = createWalletController({
  identity: () => (account.status.value.signedIn ? account.status.value.email : ''),
  now: () => Date.now(),
  catalog: () => unwrap(window.zz.account.catalog({})),
  wallet: () => unwrap(window.zz.account.wallet({})),
  ledger: () => unwrap(window.zz.account.ledger({})),
  checkout: () => unwrap(window.zz.account.createOrder({ sku: 'ai10' })),
  open: async (url) => {
    await unwrap(window.zz.app.openExternal({ url }));
  },
});
const { catalog, wallet, ledger, ledgerOpen, error, stale, refreshing, busy, phase, pending } =
  state;
const ledgerLabel = (kind: string) =>
  t(
    kind === 'daily_reward'
      ? 'creditsDailyReward'
      : kind === 'recharge'
        ? 'walletLedgerRecharge'
        : kind === 'usage'
          ? 'walletLedgerUsage'
          : kind === 'refund'
            ? 'walletLedgerRefund'
            : 'walletLedgerOther',
  );
watch(
  [() => account.status.value.signedIn, () => account.status.value.email],
  () => {
    state.reset();
    void refreshAll();
  },
  { immediate: true },
);
const onFocus = () => {
  if (account.status.value.signedIn && !busy.value) void refreshAll();
};
onMounted(() => window.addEventListener('focus', onFocus));
onBeforeUnmount(() => {
  window.removeEventListener('focus', onFocus);
  state.dispose();
});
</script>

<template>
  <section class="wallet" :class="{ compact }" :aria-label="t('creditsTitle')">
    <header v-if="!compact" class="wallet-heading">
      <div>
        <p class="wallet-eyebrow">{{ t('walletEyebrow') }}</p>
        <h3 id="wallet-title">{{ t('creditsTitle') }}</h3>
      </div>
      <button class="wallet-quiet" :disabled="refreshing || busy" @click="refreshAll()">
        {{ refreshing ? t('walletRefreshing') : t('walletRefresh') }}
      </button>
    </header>
    <p v-if="!compact" class="wallet-intro">{{ t('walletIntro') }}</p>
    <button
      v-if="compact"
      class="wallet-quiet compact-refresh"
      :disabled="refreshing || busy"
      @click="refreshAll()"
    >
      {{ refreshing ? t('walletRefreshing') : t('walletRefresh') }}
    </button>
    <p v-if="catalog?.mode === 'test'" class="wallet-notice">{{ t('walletTest') }}</p>
    <template v-if="account.status.value.signedIn">
      <div class="wallet-balance">
        <span>{{ t('creditsAvailable') }}</span><strong>{{
          wallet ? format(wallet.availableMicros) : t('walletUnsynced')
        }}</strong>
      </div>
      <dl v-if="wallet && !compact" class="wallet-totals">
        <div>
          <dt>{{ t('walletRechargeTotal') }}</dt>
          <dd>{{ format(wallet.rechargedMicros) }}</dd>
        </div>
        <div>
          <dt>{{ t('walletSpentTotal') }}</dt>
          <dd>{{ format(wallet.spentMicros) }}</dd>
        </div>
      </dl>
      <p v-if="wallet && wallet.reservedMicros > 0" class="wallet-hint">
        {{ t('walletReserved', { amount: format(wallet.reservedMicros) }) }}
      </p>
      <p v-if="stale" class="wallet-notice">{{ t('walletStale') }}</p>
    </template>
    <p v-else class="wallet-notice">{{ t('walletLogin') }}</p>
    <p v-if="wallet && wallet.availableMicros <= 0" class="wallet-notice">
      {{ t('creditsInsufficient') }}
    </p>
    <p class="wallet-hint">{{ t('creditsUsageRule') }}</p>
    <DailyCheckIn v-if="account.status.value.signedIn" @claimed="state.refresh()" />
    <p v-if="account.status.value.signedIn && !pointsPerYuan" class="wallet-hint">
      {{ t('creditsNeedConfig') }}
    </p>
    <div v-if="pending" class="wallet-pending" role="status">
      <strong>{{ phase === 'unconfirmed' ? t('walletUnconfirmed') : t('walletWaiting') }}</strong>
      <p>{{ phase === 'unconfirmed' ? t('walletUnconfirmedHint') : t('walletWaitingHint') }}</p>
      <div class="wallet-actions">
        <button :disabled="busy" @click="state.reopen()">{{ t('walletReopen') }}</button><button
          :disabled="busy"
          @click="state.stopWaiting()"
        >
          {{ t('walletStop') }}
        </button>
      </div>
      <small>{{ t('walletStopHint') }}</small>
    </div>
    <p v-else-if="phase === 'confirmed'" class="wallet-success" role="status">
      {{ t('walletConfirmed') }}
    </p>
    <div v-if="catalog?.available && catalog.offers.length" class="wallet-offer">
      <div>
        <strong>{{ t('creditsRecharge') }}</strong>
        <p>{{ t('creditsExchangeRule') }} {{ t('walletOfferHint') }}</p>
      </div>
      <button
        class="wallet-primary"
        :disabled="
          !account.status.value.signedIn ||
          !wallet ||
          stale ||
          busy ||
          refreshing ||
          !!pending ||
          account.busy.value
        "
        @click="state.purchase()"
      >
        {{
          pointsPerYuan
            ? t('creditsRechargeOffer', {
                price: money(catalog.offers[0]!.amountMicros),
                points: new Intl.NumberFormat('zh-CN').format(
                  (catalog.offers[0]!.amountMicros * pointsPerYuan) / 1_000_000,
                ),
              })
            : t('walletTopup', { amount: money(catalog.offers[0]!.amountMicros) })
        }}
      </button>
    </div>
    <p v-else class="wallet-hint">
      {{ refreshing && !catalog ? t('walletLoading') : t('walletUnavailable') }}
    </p>
    <p v-if="error" class="wallet-error" role="alert">{{ error }}</p>
    <template v-if="account.status.value.signedIn">
      <button
        class="wallet-ledger-toggle"
        :disabled="busy || refreshing"
        :aria-expanded="ledgerOpen"
        @click="state.toggleLedger()"
      >
        {{ ledgerOpen ? t('walletLedgerHide') : t('walletLedger') }}
      </button>
      <div v-if="ledgerOpen" class="wallet-ledger">
        <p v-if="!ledger.length && !refreshing && !error" class="wallet-hint">
          {{ t('walletLedgerEmpty') }}
        </p>
        <table v-else>
          <thead>
            <tr>
              <th>{{ t('walletLedgerType') }}</th>
              <th>{{ t('walletLedgerTime') }}</th>
              <th>{{ t('walletLedgerAmount') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in ledger" :key="index">
              <td>{{ ledgerLabel(item.kind) }}</td>
              <td>
                <time>{{ new Date(item.createdAt).toLocaleString('zh-CN') }}</time>
              </td>
              <td :class="{ credit: item.amountMicros > 0 }">
                {{ item.amountMicros > 0 ? '+' : '' }}{{ format(item.amountMicros) }}
              </td>
            </tr>
          </tbody>
        </table>
        <p class="wallet-hint">{{ t('walletLedgerLimit') }}</p>
      </div>
    </template>
  </section>
</template>

<style scoped src="../styles/settings-wallet.css"></style>
