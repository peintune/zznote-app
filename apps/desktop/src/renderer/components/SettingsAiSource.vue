<script setup lang="ts">
import { t } from '../i18n/zh-CN';
const props = defineProps<{
  providers: { id: string; label: string; kind: string }[];
  selected: string;
  disabled: boolean;
}>();
const emit = defineEmits<{ change: [id: string] }>();
function select(event: Event): void {
  const target = event.target as HTMLSelectElement;
  emit('change', target.value);
  // 直到主进程保存成功并返回新设置，保持已确认的选择。
  target.value = props.selected;
}
</script>
<template>
  <div class="ai-source">
    <label for="ai-chat-source">{{ t('walletAiSource') }}</label>
    <select id="ai-chat-source" :value="selected" :disabled="disabled" @change="select">
      <option value="">{{ t('walletAiDefault') }}</option>
      <option value="hosted">{{ t('walletAiHosted') }}</option>
      <option
        v-for="provider in providers.filter((item) => item.kind === 'chat')"
        :key="provider.id"
        :value="provider.id"
      >
        {{ provider.label }}
      </option>
    </select>
    <p>{{ t('walletAiSourceHint') }}</p>
  </div>
</template>
<style scoped>
.ai-source {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--zz-border-default);
  border-radius: 8px;
}
label {
  display: block;
  font-size: 12px;
  color: var(--zz-text-secondary);
  margin-bottom: 8px;
}
select {
  width: 100%;
  padding: 8px;
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  border: 1px solid var(--zz-border-default);
  border-radius: 6px;
}
p {
  font-size: 11px;
  line-height: 1.7;
  color: var(--zz-text-secondary);
  margin: 10px 0 0;
}
select:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
</style>
