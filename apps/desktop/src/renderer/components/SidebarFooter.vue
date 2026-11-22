<script setup lang="ts">
import { computed, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { useVaultStore } from '../stores/vault';
import PopMenu from './PopMenu.vue';
import type { PopMenuItem } from './pop-menu-types';
import ZzIcon from './ZzIcon.vue';

const vault = useVaultStore();

const emit = defineEmits<{
  /** 打开目录选择框并把它加为笔记库。 */
  openFolder: [];
  /** 切换到某个已注册的笔记库。 */
  switchVault: [id: string];
  /** 显示当前目录（交给主进程）。 */
  reveal: [];
  /** 今日日记 / 快速记录 / 历史版本。 */
  daily: [];
  capture: [];
  history: [];
  /** 打开设置。 */
  settings: [];
  /** 收起侧栏。 */
  collapse: [];
  /** 刷新文件树。 */
  refresh: [];
}>();

const open = ref<'vault' | 'more' | null>(null);
const copied = ref(false);

/** 库名太长时靠 CSS 截断，这里只去掉重复的扩展名。 */
const vaultName = computed(() => vault.current?.name ?? t('vaultEmpty'));

const vaultItems = computed<PopMenuItem[]>(() => {
  const list: PopMenuItem[] = [
    { key: 'open-folder', label: t('sidebarOpenFolder'), icon: 'folder-open' },
  ];

  if (vault.vaults.length > 0) {
    list.push({ key: 'divider-list', label: '', divider: true });
    // 「已打开的目录」不可能构成菜单项，用一个禁用项当分组标题。
    list.push({ key: 'label-list', label: t('sidebarOpenList'), disabled: true });
    for (const item of vault.vaults) {
      list.push({
        key: `use:${item.id}`,
        label: item.name,
        icon: item.active ? 'folder-open' : 'folder',
        checked: item.active,
      });
    }
  }

  if (vault.hasVault) {
    list.push({ key: 'divider-path', label: '', divider: true });
    list.push({ key: 'reveal', label: t('sidebarShowCurrent'), icon: 'external' });
    list.push({ key: 'copy-path', label: t('sidebarCopyPath'), icon: 'copy' });
  }

  return list;
});

const moreItems: PopMenuItem[] = [
  { key: 'daily', label: t('sidebarDaily'), icon: 'calendar' },
  { key: 'capture', label: t('sidebarCapture'), icon: 'inbox' },
  { key: 'history', label: t('sidebarHistory'), icon: 'history' },
  { key: 'divider-a', label: '', divider: true },
  { key: 'refresh', label: t('workspaceRefresh'), icon: 'refresh' },
];

function onVaultSelect(key: string): void {
  open.value = null;
  if (key === 'open-folder') return emit('openFolder');
  if (key === 'reveal') return emit('reveal');
  if (key === 'copy-path') {
    void copyPath();
    return;
  }
  if (key.startsWith('use:')) emit('switchVault', key.slice(4));
}

async function copyPath(): Promise<void> {
  const root = vault.current?.root;
  if (!root) return;
  try {
    await navigator.clipboard.writeText(root);
    copied.value = true;
    window.setTimeout(() => (copied.value = false), 1500);
  } catch {
    // 剪贴板被系统拒绝时静默：用户还能用「显示当前目录」拿到路径。
  }
}

function onMoreSelect(key: string): void {
  open.value = null;
  switch (key) {
    case 'daily':
      return emit('daily');
    case 'capture':
      return emit('capture');
    case 'history':
      return emit('history');
    case 'refresh':
      return emit('refresh');
    default:
      return;
  }
}
</script>

<template>
  <footer class="footer">
    <button class="icon-button" :title="t('sidebarCollapse')" @click="emit('collapse')">
      <ZzIcon name="sidebar" :size="18" />
    </button>

    <div class="picker">
      <button
        class="vault-button"
        :aria-expanded="open === 'vault'"
        :title="vault.current?.root ?? t('sidebarNoVaultHint')"
        @click="open = open === 'vault' ? null : 'vault'"
      >
        <ZzIcon :name="copied ? 'check' : 'folder'" :size="18" class="vault-icon" />
        <span class="vault-name">{{ copied ? t('sidebarPathCopied') : vaultName }}</span>
        <ZzIcon name="chevron-down" :size="11" class="vault-caret" />
      </button>

      <PopMenu
        v-if="open === 'vault'"
        direction="up"
        :items="vaultItems"
        @select="onVaultSelect"
        @close="open = null"
      />
    </div>

    <div class="more-wrap">
      <button
        class="icon-button"
        :aria-expanded="open === 'more'"
        :title="t('sidebarMore')"
        @click="open = open === 'more' ? null : 'more'"
      >
        <ZzIcon name="more" :size="18" />
      </button>

      <PopMenu
        v-if="open === 'more'"
        direction="up"
        :items="moreItems"
        @select="onMoreSelect"
        @close="open = null"
      />
    </div>
    <button
      class="icon-button settings-button"
      :title="t('settingsTitle')"
      @click="emit('settings')"
    >
      <ZzIcon name="settings" :size="18" />
      <span>{{ t('settingsTitle') }}</span>
    </button>
  </footer>
</template>

<style scoped>
.footer {
  container: sidebar-footer / inline-size;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
  height: var(--zz-statusbar-height);
  padding: 0 var(--zz-space-2);
  border-top: 1px solid var(--zz-border-subtle);
}

.icon-button {
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-tertiary);
}

.icon-button:hover,
.icon-button[aria-expanded='true'] {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.settings-button span {
  display: none;
}

@container sidebar-footer (min-width: 210px) {
  .settings-button {
    width: auto;
    display: flex;
    align-items: center;
    gap: var(--zz-space-1);
    padding-inline: var(--zz-space-1);
    font-size: var(--zz-font-sm);
    white-space: nowrap;
  }

  .settings-button span {
    display: inline;
  }
}

/* 目录按钮和它的弹出层要共用定位上下文 */
.picker,
.more-wrap {
  position: relative;
  min-width: 0;
}

.picker {
  flex: 1;
}

.vault-button {
  width: 100%;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 var(--zz-space-1);
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-md);
  font-weight: 500;
  text-align: left;
}

.vault-button:hover,
.vault-button[aria-expanded='true'] {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.vault-icon {
  flex: 0 0 auto;
  color: var(--zz-text-tertiary);
}

.vault-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vault-caret {
  flex: 0 0 auto;
  color: var(--zz-text-tertiary);
}
</style>
