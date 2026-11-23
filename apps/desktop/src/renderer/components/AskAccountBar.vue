<script setup lang="ts">
import { ref, watch } from 'vue';
import { t } from '../i18n/zh-CN';
import { unwrap } from '../lib/ipc';
import { useAccountStore } from '../stores/account';
import { useCreditsStore } from '../stores/credits';
import { useAiAccountUi } from '../stores/ai-account-ui';
const props = defineProps<{ visible: boolean; working: boolean }>();
const emit = defineEmits<{ changed: []; settings: [] }>();
const account = useAccountStore(),
  credits = useCreditsStore();
const ui = useAiAccountUi();
const custom = ref<boolean>();
async function refresh() {
  try {
    const settings = await unwrap(window.zz.ai.getSettings({}));
    custom.value =
      settings.routing.chat !== 'hosted' && settings.providers.some((p) => p.kind === 'chat');
  } catch {
    /* 保留上次服务显示。 */
  }
  if (!custom.value) {
    await account.refresh();
    if (account.status.value.signedIn) void credits.refresh();
  }
  emit('changed');
  if (props.visible && !account.status.value.signedIn && !custom.value) ui.open();
}
watch(
  () => props.visible,
  (visible) => {
    if (visible) void refresh();
  },
  { immediate: true },
);
watch(
  () => props.working,
  (value, old) => {
    if (old && !value && props.visible && !custom.value && account.status.value.signedIn)
      void credits.refresh();
  },
);
function points() {
  const c = credits.data.value;
  return c?.pointsPerYuan
    ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 }).format(
        (c.wallet.availableMicros * c.pointsPerYuan) / 1_000_000,
      )
    : null;
}
async function ensureAccess(): Promise<boolean> {
  await refresh();
  if (!custom.value && !account.status.value.signedIn) {
    ui.open();
    return false;
  }
  return true;
}
defineExpose({
  ensureAccess,
  open: () => {
    if (!custom.value) ui.open();
  },
});
</script>
<template>
  <div v-if="custom === false" class="ask-account-bar">
    <template v-if="account.status.value.signedIn">
      <span>{{
        points() === null || credits.error.value
          ? t('creditsBalanceUnknown')
          : t('creditsUnit', { points: points()! })
      }}</span>
      <a href="#ai-credits" @click.prevent="ui.open()">{{ t('creditsRecharge') }}</a>
    </template>
    <a v-else href="#ai-account" @click.prevent="ui.open()">{{ t('creditsLoginAction') }}</a>
  </div>
</template>
<style scoped>
.ask-account-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin: 4px 16px 0;
  min-height: 18px;
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-xs);
  font-variant-numeric: tabular-nums;
}
a {
  color: var(--zz-brand);
  text-underline-offset: 2px;
}
a:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
</style>
