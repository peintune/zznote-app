<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../i18n/zh-CN';
import ZzIcon from './ZzIcon.vue';
const emit = defineEmits<{ open: [] }>();
const shortcut = computed(() =>
  document.documentElement.dataset.platform === 'darwin' ? '⌘P' : 'Ctrl+P',
);
</script>
<template>
  <button
    type="button"
    class="sidebar-search"
    :aria-label="t('workspaceSearch')"
    @click="emit('open')"
  >
    <ZzIcon name="search" :size="15" /><span>{{ t('workspaceSearch') }}</span
    ><kbd>{{ shortcut }}</kbd>
  </button>
</template>
<style scoped>
.sidebar-search {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 12px 10px;
  padding: 0 10px;
  min-height: 33px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-surface);
  color: var(--zz-text-secondary);
  text-align: left;
}
.sidebar-search:hover {
  border-color: var(--zz-brand);
  color: var(--zz-text-primary);
}
span {
  flex: 1;
}
kbd {
  font: inherit;
  font-size: 11px;
  color: var(--zz-text-tertiary);
}
</style>
