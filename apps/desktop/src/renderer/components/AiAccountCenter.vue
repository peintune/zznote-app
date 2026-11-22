<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../i18n/zh-CN';
import { errorText } from '../lib/ipc';
import { needsCheckIn, shanghaiDay } from '../lib/checkin-reminder';
import { useAccountStore } from '../stores/account';
import { useCreditsStore } from '../stores/credits';
import { useAiAccountUi } from '../stores/ai-account-ui';
import AiAccountDialog from './AiAccountDialog.vue';
import ZzIcon from './ZzIcon.vue';
const emit = defineEmits<{ settings: [] }>();
const account = useAccountStore(),
  credits = useCreditsStore(),
  ui = useAiAccountUi();
const now = ref(Date.now()),
  notice = ref('');
const dismissKey = 'zznote.checkin.dismissedDay';
const dismissedDay = ref('');
try {
  dismissedDay.value = localStorage.getItem(dismissKey) ?? '';
} catch {
  /* 内存偏好仍可用。 */
}
function dismiss() {
  dismissedDay.value = shanghaiDay(now.value);
  try {
    localStorage.setItem(dismissKey, dismissedDay.value);
  } catch {
    /* 关闭动作不依赖存储。 */
  }
}
let interval: ReturnType<typeof setInterval> | undefined;
let hideNotice: ReturnType<typeof setTimeout> | undefined;
const visible = computed(() =>
  needsCheckIn(account.status.value.signedIn, credits.data.value, now.value, dismissedDay.value),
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
    <aside
      v-if="visible && !ui.opened.value"
      class="daily-reminder-card"
      :aria-label="t('creditsCheckIn')"
    >
      <button class="daily-reminder-close" :aria-label="t('creditsReminderClose')" @click="dismiss">
        <ZzIcon name="close" :size="12" />
      </button>
      <div class="daily-reminder-heading">
        <ZzIcon name="sparkles" :size="18" /><strong>{{ t('creditsCheckIn') }}</strong>
      </div>
      <p>{{ t('creditsReminderHint') }}</p>
      <button
        class="daily-reminder-button"
        :disabled="credits.busy.value || account.busy.value"
        @click="checkIn"
      >
        {{ t('creditsReminderClaim') }}<span aria-hidden="true">{{ t('creditsReminderBonus') }}</span>
      </button>
    </aside>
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
  bottom: 112px;
  z-index: 120;
  max-width: min(340px, calc(100vw - 32px));
}
.daily-reminder-card {
  position: relative;
  width: min(218px, calc(100vw - 32px));
  box-sizing: border-box;
  padding: 18px 16px 14px;
  border: 1px solid color-mix(in srgb, var(--zz-brand) 18%, var(--zz-border-subtle));
  border-radius: 16px;
  background: var(--zz-bg-surface);
  box-shadow: 0 10px 36px color-mix(in srgb, var(--zz-text-primary) 16%, transparent);
}
.daily-reminder-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--zz-brand);
  font-size: 14px;
}
.daily-reminder-card p {
  margin: 10px 0 14px;
  color: var(--zz-text-secondary);
  font-size: 12px;
  line-height: 1.7;
}
.daily-reminder-close {
  position: absolute;
  top: 7px;
  right: 7px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  color: var(--zz-text-secondary);
  cursor: pointer;
}
.daily-reminder-close:hover {
  background: var(--zz-bg-hover);
}
.daily-reminder-button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 34px;
  border: none;
  border-radius: 7px;
  padding: 6px 10px;
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.daily-reminder-button:disabled {
  opacity: 0.5;
  cursor: default;
}
.daily-reminder button:focus-visible {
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
