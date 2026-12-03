<script setup lang="ts">
import { computed, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { useVaultStore } from '../stores/vault';
import ContextMenu from './ContextMenu.vue';
import FileTypeIcon from './FileTypeIcon.vue';
import ZzIcon from './ZzIcon.vue';

const vault = useVaultStore();
const emit = defineEmits<{
  open: [relPath: string];
  close: [relPath: string];
  closeTabs: [relPaths: string[], preferred: string];
  reveal: [];
}>();

const menu = ref<{ relPath: string; x: number; y: number } | null>(null);
const menuActions = computed(() => {
  const paths = vault.tabs.map((tab) => tab.relPath);
  const index = paths.findIndex((path) => path === menu.value?.relPath);
  if (index < 0) return [];
  return [
    { key: 'left', label: t('workspaceCloseTabsLeft'), paths: paths.slice(0, index) },
    { key: 'right', label: t('workspaceCloseTabsRight'), paths: paths.slice(index + 1) },
    {
      key: 'others',
      label: t('workspaceCloseTabsOthers'),
      paths: paths.filter((_, i) => i !== index),
    },
  ].map((item) => ({ ...item, disabled: item.paths.length === 0 }));
});

function openMenu(event: MouseEvent, relPath: string): void {
  // 键盘打开上下文菜单时，以标签的位置为锚点。
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  menu.value = {
    relPath,
    x: event.clientX || rect.left,
    y: event.clientY || rect.bottom,
  };
}

function selectAction(key: string): void {
  const target = menu.value?.relPath;
  const action = menuActions.value.find((item) => item.key === key);
  menu.value = null;
  if (target && action && !action.disabled) emit('closeTabs', action.paths, target);
}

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
        @contextmenu.prevent="openMenu($event, tab.relPath)"
      >
        <button
          class="activate"
          :aria-current="tab.relPath === vault.activePath ? 'page' : undefined"
          :title="tab.relPath"
          @click="emit('open', tab.relPath)"
        >
          <FileTypeIcon :path="tab.relPath" />
          <span class="label">{{ tab.title }}</span>
          <span v-if="tab.dirty" class="dirty" :title="t('editorUnsaved')" />
        </button>
        <button
          class="close"
          :title="t('workspaceCloseTab', { name: tab.title })"
          @click="emit('close', tab.relPath)"
        >
          <ZzIcon name="close" :size="13" />
        </button>
      </div>
    </div>
    <button
      v-if="vault.activePath"
      class="reveal"
      :title="t('workspaceRevealActiveFile')"
      :aria-label="t('workspaceRevealActiveFile')"
      @click="emit('reveal')"
    >
      <ZzIcon name="locate" :size="17" />
    </button>
    <Teleport to="body">
      <ContextMenu
        v-if="menu && menuActions.length"
        :key="menu.relPath"
        :x="menu.x"
        :y="menu.y"
        :items="menuActions"
        @select="selectAction"
        @close="menu = null"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.tabbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  background: var(--zz-bg-canvas);
  margin: 8px var(--workspace-inset) 0;
  overflow: hidden;
}

.tabs {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--zz-space-1);
  padding: 0;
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

.close:hover,
.reveal:hover {
  background: var(--zz-bg-active);
  color: var(--zz-text-primary);
}

.reveal {
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  margin-left: var(--zz-space-2);
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-md);
  color: var(--zz-text-secondary);
}
</style>
