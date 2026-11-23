<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import ZzIcon from './ZzIcon.vue';
defineProps<{ askOpen: boolean }>();
const emit = defineEmits<{ ask: [] }>();
</script>
<template>
  <header class="titlebar zz-drag">
    <div class="brand" aria-hidden="true">
      <span class="brand-mark"><i /><i /></span>{{ t('workspaceBrand') }}
    </div>
    <button
      class="ai-toggle zz-no-drag"
      type="button"
      :aria-label="t('workspaceAssistant')"
      :title="`${t('workspaceAssistant')} (⌘/Ctrl+J)`"
      :aria-expanded="askOpen"
      aria-controls="assistant-sidebar"
      @click="emit('ask')"
    >
      <ZzIcon name="assistant" />
    </button>
  </header>
</template>
<style scoped>
.titlebar {
  height: var(--zz-titlebar-height);
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 calc(14px + var(--zz-window-controls-width)) 0
    max(18px, calc(var(--zz-traffic-light-width) + 12px));
  background: var(--zz-bg-canvas);
  border-bottom: 1px solid var(--zz-border-subtle);
  user-select: none;
}
.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--zz-brand);
  font-family: var(--zz-font-heading);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: 0.06em;
}
.brand-mark {
  display: block;
  position: relative;
  width: 22px;
  height: 24px;
}
.brand-mark i {
  position: absolute;
  width: 14px;
  height: 13px;
  transform: skew(-22deg);
  background: var(--zz-brand);
}
.brand-mark i:first-child {
  left: 1px;
  top: 3px;
  opacity: 0.45;
}
.brand-mark i:last-child {
  left: 7px;
  top: 9px;
}
.ai-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: var(--zz-radius-sm);
  background: transparent;
  color: var(--zz-brand);
}
.ai-toggle:hover,
.ai-toggle[aria-expanded='true'] {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}
.ai-toggle:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 3px;
}
</style>
