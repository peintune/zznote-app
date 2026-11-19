<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../i18n/zh-CN';
import { errorText } from '../lib/ipc';
import { needsCheckIn } from '../lib/checkin-reminder';
import { useAccountStore } from '../stores/account';
import { useCreditsStore } from '../stores/credits';
import { useAiAccountUi } from '../stores/ai-account-ui';
import AiAccountDialog from './AiAccountDialog.vue';
const emit = defineEmits<{ settings: [] }>();
const account = useAccountStore(),
  credits = useCreditsStore(),
  ui = useAiAccountUi();
const now = ref(Date.now()),
  notice = ref('');
let interval: ReturnType<typeof setInterval> | undefined;
let hideNotice: ReturnType<typeof setTimeout> | undefined;
const visible = computed(() =>
  needsCheckIn(account.status.value.signedIn, credits.data.value, now.value),
);
async function refresh() {
  now.value = Date.now();
  await account.refresh();
  if (account.status.value.signedIn) await credits.refresh();
}
function showNotice(text: string) {
  notice.value = text;
  clearTimeout(hideNotice);
  hideNotice = setTimeout(() => (notice.value = ''), 5000);
}
async function checkIn() {
  if (!account.status.value.signedIn) {
    ui.open('checkin');
    return;
  }
  try {
    if (await credits.checkIn())
      showNotice(
        !credits.data.value?.checkedIn
          ? t('creditsNotReady')
          : credits.notice.value
            ? t('creditsClaimSuccess', { points: credits.notice.value })
            : t('creditsClaimed'),
      );
    else if (credits.error.value) showNotice(credits.error.value);
  } catch (error) {
    showNotice(errorText(error));
  }
}
watch(
  () => account.status.value.signedIn,
  () => {
    if (account.status.value.signedIn) {
      if (ui.opened.value && ui.intent.value === 'checkin') void checkIn();
      else void credits.refresh();
    } else {
      notice.value = '';
      clearTimeout(hideNotice);
    }
  },
);
onMounted(() => {
  void refresh();
  window.addEventListener('focus', refresh);
  interval = setInterval(() => {
    void refresh();
  }, 60000);
});
onBeforeUnmount(() => {
  window.removeEventListener('focus', refresh);
  clearInterval(interval);
  clearTimeout(hideNotice);
});
</script>
<template>
  <div class="daily-reminder">
    <button
      v-if="visible && !ui.opened.value"
      class="daily-reminder-button"
      :disabled="credits.busy.value || account.busy.value"
      @click="checkIn"
    >
      <span aria-hidden="true">＋</span>{{ t('creditsCheckIn') }}
    </button>
    <p v-if="notice" class="daily-reminder-notice" role="status">{{ notice }}</p>
  </div>
  <AiAccountDialog
    v-if="ui.opened.value"
    @close="
      ui.close();
      void refresh();
    "
    @settings="
      ui.close();
      emit('settings');
    "
  />
</template>
<style scoped>
.daily-reminder {
  position: fixed;
  left: 16px;
  bottom: 82px;
  z-index: 120;
  max-width: min(340px, calc(100vw - 32px));
}
.daily-reminder-button {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border: 1px solid var(--zz-border-default);
  border-radius: 9px;
  background: var(--zz-bg-raised);
  color: var(--zz-brand);
  box-shadow: var(--zz-shadow-sm);
  font-size: 12px;
  cursor: pointer;
}
.daily-reminder-button:disabled {
  opacity: 0.5;
  cursor: default;
}
.daily-reminder-button:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 3px;
}
.daily-reminder-notice {
  padding: 12px;
  border: 1px solid var(--zz-border-default);
  border-radius: 8px;
  background: var(--zz-bg-raised);
  color: var(--zz-text-primary);
  box-shadow: var(--zz-shadow-sm);
  font-size: 12px;
  line-height: 1.7;
}
</style>
