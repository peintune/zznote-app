<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import { useCreditsStore } from '../stores/credits';
const emit = defineEmits<{ claimed: [] }>();
const credits = useCreditsStore();
async function claim() {
  if (await credits.checkIn()) emit('claimed');
}
</script>
<template>
  <div class="daily-check-in">
    <div>
      <strong>{{ t('creditsCheckIn') }}</strong>
      <p>{{ t('creditsCheckInHint') }}</p>
    </div>
    <button
      :disabled="
        credits.busy.value || !credits.data.value?.enabled || credits.data.value?.checkedIn
      "
      @click="claim"
    >
      {{
        credits.data.value?.checkedIn
          ? t('creditsClaimed')
          : credits.data.value?.enabled
            ? t('creditsClaim', { points: credits.data.value.dailyPoints })
            : t('creditsNotReady')
      }}
    </button>
    <p v-if="credits.notice.value" role="status">
      {{ t('creditsClaimSuccess', { points: credits.notice.value }) }}
    </p>
    <p v-if="credits.error.value" class="error" role="alert">{{ credits.error.value }}</p>
  </div>
</template>
<style scoped>
.daily-check-in {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--zz-border-default);
  padding: 18px 0;
  margin-top: 18px;
  font-size: 12px;
}
strong {
  font-weight: 500;
}
p {
  font-size: 11px;
  color: var(--zz-text-secondary);
  line-height: 1.7;
  margin: 6px 0 0;
}
button {
  border: 1px solid var(--zz-border-default);
  border-radius: 7px;
  background: var(--zz-bg-surface);
  padding: 8px 12px;
  color: var(--zz-text-primary);
  cursor: pointer;
  font-size: 12px;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
.error {
  color: var(--zz-danger);
}
</style>
