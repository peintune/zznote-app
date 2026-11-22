<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import { fileVisual } from '../lib/file-types';
import { useVaultStore } from '../stores/vault';
import ZzIcon from './ZzIcon.vue';

const vault = useVaultStore();
const emit = defineEmits<{ open: [relPath: string]; close: [relPath: string] }>();

function onAuxClick(event: MouseEvent, relPath: string): void {
  if (event.button === 1) emit('close', relPath);
}
</script>

<template>
  <div v-if="vault.tabs.length > 0" class="tabbar">
    <div class="tabs">
      <div
        v-for="tab in vault.tabs"
        :key="tab.relPath"
        class="tab"
        :class="{ active: tab.relPath === vault.activePath }"
        @auxclick="onAuxClick($event, tab.relPath)"
      >
        <button
          class="activate"
          :aria-current="tab.relPath === vault.activePath ? 'page' : undefined"
          :title="tab.relPath"
          @click="emit('open', tab.relPath)"
        >
          <ZzIcon :name="fileVisual(tab.relPath).icon" :size="15" />
          <span class="label">{{ tab.title }}</span>
          <span v-if="tab.dirty" class="dirty" :title="t('editorUnsaved')" />
        </button>
        <button class="close" :title="t('workspaceCloseTab', { name: tab.title })" @click="emit('close', tab.relPath)">
          <ZzIcon name="close" :size="13" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tabbar {
  height: var(--zz-tabbar-height);
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  background: var(--zz-bg-canvas);
  border-bottom: 1px solid var(--zz-border-subtle);
  overflow: hidden;
}

.tabs {
  display: flex;
  align-items: center;
  gap: var(--zz-space-1);
  padding: 3px var(--zz-space-3);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tab {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  height: 32px;
  max-width: 220px;
  padding-right: var(--zz-space-1);
  border-radius: var(--zz-radius-md);
  color: var(--zz-text-secondary);
  white-space: nowrap;
}

.tab:hover {
  background: var(--zz-bg-hover);
}

.tab.active {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
  font-weight: 600;
}

.activate {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  min-width: 0;
  padding: 0 var(--zz-space-2);
  border-radius: var(--zz-radius-md);
}

.label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dirty {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--zz-brand);
  flex: 0 0 auto;
}

.close {
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-tertiary);
  opacity: 0;
  pointer-events: none;
}

.tab:hover .close,
.tab:focus-within .close,
.tab.active .close {
  opacity: 1;
  pointer-events: auto;
}

.close:hover {
  background: var(--zz-bg-active);
  color: var(--zz-text-primary);
}
</style>
