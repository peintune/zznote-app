<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';

import { DEFAULT_SIDEBAR_WIDTH, useSidebarResize } from '../composables/useSidebarResize';
import { useTreeMenu } from '../composables/useTreeMenu';
import { t } from '../i18n/zh-CN';
import { useFilesStore } from '../stores/files';
import { useTreeStore } from '../stores/tree';
import { useUiStore } from '../stores/ui';
import { useVaultStore } from '../stores/vault';
import ContextMenu from './ContextMenu.vue';
import FileTreeNode from './FileTreeNode.vue';
import SidebarSearch from './SidebarSearch.vue';
import SidebarFilter from './SidebarFilter.vue';
import SidebarFooter from './SidebarFooter.vue';
// 样式外置（见 styles/sidebar.css 顶部说明）。
import '../styles/sidebar.css';
import ZzIcon from './ZzIcon.vue';

const vault = useVaultStore();
const tree = useTreeStore();
const files = useFilesStore();
const ui = useUiStore();
const sidebar = ref<HTMLElement | null>(null);
const resize = useSidebarResize({
  getWidth: () => sidebar.value?.getBoundingClientRect().width ?? ui.sidebarWidth,
  setWidth: ui.setSidebarWidth,
  defaultWidth: DEFAULT_SIDEBAR_WIDTH,
  direction: 1,
});

const emit = defineEmits<{
  open: [path: string];
  createNote: [dir: string];
  search: [];
  import: [];
  /** ED-06：今日日记 / 快速记录 / 历史版本。 */
  daily: [];
  capture: [];
  history: [];
  /** UI-03：底栏的设置入口。 */
  settings: [];
  /** UI-03：底栏要求打开一个新目录作为笔记库。 */
  openVault: [];
}>();

const menu = useTreeMenu((dir) => emit('createNote', dir));
const filterInput = ref('');
const showFilter = ref(false);
const filterButton = ref<HTMLButtonElement | null>(null);

const activePath = computed(() => vault.activePath);

onMounted(async () => {
  if (vault.hasVault) await tree.load('');
});

// 切换笔记库后重建树。
watch(
  () => vault.currentId,
  async (next, previous) => {
    if (next === previous) return;
    tree.reset();
    filterInput.value = '';
    showFilter.value = false;
    if (next) await tree.load('');
  },
);

// 过滤：输入即写入 store，展示扁平命中列表。
watch(filterInput, (value) => {
  tree.filter = value;
});

async function refresh(): Promise<void> {
  await tree.reload();
}

function toggleFilter(): void {
  showFilter.value = !showFilter.value;
  if (!showFilter.value) {
    filterInput.value = '';
    filterButton.value?.focus();
  }
}

async function onMoved(payload: { from: string; toDir: string }): Promise<void> {
  await files.moveTo(payload.from, payload.toDir);
}

async function onSwitchVault(id: string): Promise<void> {
  await vault.use(id);
}

async function onRevealCurrent(): Promise<void> {
  // 根目录用空串表示，主进程会 openPath 库根。
  await files.revealInFolder('');
}

async function revealFile(path: string): Promise<void> {
  const vaultId = vault.currentId;
  filterInput.value = '';
  showFilter.value = false;
  await tree.reveal(path);
  await nextTick();
  if (vaultId !== vault.currentId || path !== vault.activePath) return;
  const row = sidebar.value?.querySelector<HTMLElement>(
    `[role="treeitem"][data-path="${CSS.escape(path)}"]`,
  );
  row?.scrollIntoView({ block: 'nearest' });
  row?.focus({ preventScroll: true });
}

defineExpose({ revealFile });
</script>

<template>
  <aside
    ref="sidebar"
    class="sidebar zz-sidebar"
    :style="{ width: `${ui.sidebarWidth}px` }"
    :class="{ resizing: resize.dragging.value }"
  >
    <div v-if="vault.hasVault" class="sidebar-actions">
      <SidebarSearch @open="emit('search')" />
      <button
        class="icon-button new-note"
        :title="t('treeNewNote')"
        @click="emit('createNote', '')"
      >
        <ZzIcon name="plus" :size="16" />
        {{ t('treeNewNote') }}
      </button>
    </div>

    <div class="header">
      <h2 id="workspace-files">{{ t('workspaceFiles') }}</h2>
      <button
        v-if="vault.hasVault"
        ref="filterButton"
        class="icon-button"
        :title="t('workspaceFilter')"
        :aria-expanded="showFilter"
        @click="toggleFilter"
      >
        <ZzIcon name="filter" :size="16" />
      </button>
    </div>

    <div class="body" @contextmenu.self="menu.openOnBlank">
      <SidebarFilter
        v-if="showFilter && vault.hasVault"
        v-model:keyword="filterInput"
        @open="emit('open', $event)"
        @clear="filterInput = ''"
        @close="toggleFilter"
      />

      <p v-if="!vault.hasVault" class="empty">
        {{ t('sidebarNoVaultHint') }}
      </p>

      <p v-else-if="tree.rootState.error" class="empty error">
        {{ tree.rootState.error }}
      </p>

      <template v-else-if="!filterInput.trim()">
        <div v-if="tree.rootEntries.length" role="tree" aria-labelledby="workspace-files">
          <FileTreeNode
            v-for="entry in tree.rootEntries"
            :key="entry.path"
            :entry="entry"
            :depth="0"
            :active-path="activePath"
            @open="emit('open', $event)"
            @context="menu.open"
            @moved="onMoved"
          />
        </div>
        <p v-else-if="tree.rootState.loaded" class="empty">{{ t('workspaceNoFiles') }}</p>
      </template>
    </div>

    <SidebarFooter
      @open-folder="emit('openVault')"
      @switch-vault="onSwitchVault"
      @reveal="onRevealCurrent"
      @daily="emit('daily')"
      @capture="emit('capture')"
      @history="emit('history')"
      @refresh="refresh"
      @settings="emit('settings')"
      @collapse="ui.toggleSidebar()"
    />

    <!-- 右侧边缘的调宽手柄：5px 命中区，悬停变 col-resize -->
    <div
      class="resizer"
      :title="t('sidebarResize')"
      role="separator"
      aria-orientation="vertical"
      @pointerdown="resize.start"
      @dblclick="resize.reset"
    />

    <ContextMenu
      v-if="menu.state.value"
      :x="menu.state.value.x"
      :y="menu.state.value.y"
      :items="menu.items.value"
      @select="menu.select"
      @close="menu.close"
    />
  </aside>
</template>
