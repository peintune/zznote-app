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
    :title="t('workspaceSearch')"
    @click="emit('open')"
  >
    <ZzIcon name="search" :size="16" />
    <span>{{ t('workspaceSearch') }}</span>
    <kbd aria-hidden="true">{{ shortcut }}</kbd>
  </button>
</template>
<style scoped>
.sidebar-search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 var(--zz-space-2);
  min-height: 34px;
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
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
kbd {
  font: inherit;
  flex: 0 0 auto;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}
</style>
