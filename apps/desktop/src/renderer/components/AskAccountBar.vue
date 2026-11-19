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
const custom = ref(false);
async function refresh() {
  await account.refresh();
  try {
    const settings = await unwrap(window.zz.ai.getSettings({}));
    custom.value =
      settings.routing.chat !== 'hosted' && settings.providers.some((p) => p.kind === 'chat');
  } catch {
    /* 保留上次服务显示。 */
  }
  if (account.status.value.signedIn) await credits.refresh();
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
    if (old && !value && props.visible) void credits.refresh();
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
    ui.open();
  },
});
</script>
<template>
  <div class="ask-account-bar">
    <template v-if="!account.status.value.signedIn"
      ><div>
        <strong>{{ t(custom ? 'creditsConfigured' : 'creditsLoginRequired') }}</strong><small>{{
          t('creditsLoginNote')
        }}</small>
      </div>
      <button @click="ui.open()">{{ t('creditsLoginAction') }}</button></template
    >
    <template v-else
      ><div>
        <strong>{{ custom ? t('creditsConfigured') : t('creditsBuiltin') }}</strong><small>{{
          points() === null || credits.error.value
            ? t('creditsBalanceUnknown')
            : t('creditsUnit', { points: points()! })
        }}</small>
      </div>
      <button @click="ui.open()">{{ t('creditsManage') }}</button></template
    >
  </div>
</template>
<style scoped>
.ask-account-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 12px 10px;
  padding: 11px 12px;
  border: 1px solid var(--zz-border-default);
  border-radius: 8px;
  background: var(--zz-bg-canvas);
  font-size: 11px;
}
strong {
  font-weight: 500;
  color: var(--zz-text-primary);
}
small {
  display: block;
  color: var(--zz-text-secondary);
  line-height: 1.6;
  margin-top: 3px;
}
button {
  flex-shrink: 0;
  border: 1px solid var(--zz-border-default);
  border-radius: 6px;
  padding: 7px 9px;
  background: var(--zz-bg-surface);
  color: var(--zz-brand);
  font-size: 11px;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
</style>
