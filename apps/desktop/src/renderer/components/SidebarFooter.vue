<!--
  侧栏底栏（UI-03）：目录选择 + 更多操作。

  位置参考旧版 zznote 的左下角：左边是「收起侧栏」，中间是当前目录（点开可
  换目录/看已打开的目录），右边是更多。目录切换放底部而不是顶部，是因为
  顶栏和 macOS 的窗口按钮抢位置，而底部这一行永远稳定可点。
-->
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
  { key: 'refresh', label: t('commonRetry'), icon: 'refresh' },
  { key: 'settings', label: t('settingsTitle'), icon: 'settings' },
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
    case 'settings':
      return emit('settings');
    default:
      return;
  }
}
</script>

<template>
  <footer class="footer">
    <button class="icon-button" :title="t('sidebarCollapse')" @click="emit('collapse')">
      <ZzIcon name="panel-collapse" :size="14" />
    </button>

    <div class="picker">
      <button
        class="vault-button"
        :class="{ active: open === 'vault' }"
        :title="vault.current?.root ?? t('sidebarNoVaultHint')"
        @click="open = open === 'vault' ? null : 'vault'"
      >
        <ZzIcon :name="copied ? 'check' : 'folder'" :size="13" class="vault-icon" />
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
        :class="{ active: open === 'more' }"
        :title="t('sidebarMore')"
        @click="open = open === 'more' ? null : 'more'"
      >
        <ZzIcon name="more" :size="14" />
      </button>

      <PopMenu
        v-if="open === 'more'"
        direction="up"
        :items="moreItems"
        @select="onMoreSelect"
        @close="open = null"
      />
    </div>
  </footer>
</template>

<style scoped>
.footer {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
  /*
    与编辑器状态栏共用 token：两条底栏在同一水平线上，高度不一致会让
    各自的上边框错位，看起来像两条断开的线。
  */
  height: var(--zz-statusbar-height);
  padding: 0 var(--zz-space-2) 0 var(--zz-space-1);
  border-top: 1px solid var(--zz-border-subtle);
}

.icon-button {
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-tertiary);
}

.icon-button:hover,
.icon-button.active {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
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
  height: 24px;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 4px;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-sm);
  text-align: left;
}

.vault-button:hover,
.vault-button.active {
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
