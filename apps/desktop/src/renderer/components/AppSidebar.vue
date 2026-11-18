<!--
  左侧栏（UI-01 + UI-02 + UI-03）：操作条 + 文件树 + 过滤 + 底栏。

  顶部只放「对当前库动手」的动作（新建、日记、收集、历史、刷新、搜索），
  目录切换与设置沉到最底部（`SidebarFooter`）——那是低频动作，
  和 macOS 的窗口按钮抢不到位置，放底下反而最稳。

  过滤逻辑在 SidebarFilter 里，本组件只管布局与数据加载。
-->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';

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
const menu = useTreeMenu();
const sidebar = ref<HTMLElement | null>(null);
const resize = useSidebarResize({
  getWidth: () => sidebar.value?.getBoundingClientRect().width ?? ui.sidebarWidth,
  setWidth: ui.setSidebarWidth,
  defaultWidth: DEFAULT_SIDEBAR_WIDTH,
  direction: 1,
});

const emit = defineEmits<{
  open: [path: string];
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

const filterInput = ref('');
const showFilter = ref(false);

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

function clearFilter(): void {
  filterInput.value = '';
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
</script>

<template>
  <aside
    ref="sidebar"
    class="sidebar zz-sidebar"
    :style="{ width: `${ui.sidebarWidth}px` }"
    :class="{ resizing: resize.dragging.value }"
  >
    <div class="sidebar-heading">
      <span>{{ t('workspaceNotes') }}</span>
    </div>
    <SidebarSearch v-if="vault.hasVault" @open="emit('search')" />

    <div class="header">
      <button class="icon-button" :title="t('treeNewNote')" @click="files.createNote('')">
        <ZzIcon name="plus" :size="15" />
      </button>
      <button class="icon-button" :title="t('sidebarDaily')" @click="emit('daily')">
        <ZzIcon name="calendar" :size="15" />
      </button>
      <button class="icon-button" :title="t('sidebarCapture')" @click="emit('capture')">
        <ZzIcon name="inbox" :size="15" />
      </button>
      <button class="icon-button" :title="t('sidebarHistory')" @click="emit('history')">
        <ZzIcon name="history" :size="15" />
      </button>

      <span class="spacer" />

      <button class="icon-button" :title="t('commonRetry')" @click="refresh">
        <ZzIcon name="refresh" :size="14" />
      </button>
      <button
        class="icon-button"
        :title="t('search')"
        :aria-pressed="showFilter"
        @click="showFilter = !showFilter"
      >
        <ZzIcon name="search" :size="14" />
      </button>
    </div>

    <SidebarFilter
      v-if="showFilter"
      v-model:keyword="filterInput"
      @open="emit('open', $event)"
      @clear="clearFilter"
    />

    <div class="body" @contextmenu.self="menu.openOnBlank">
      <p v-if="!vault.hasVault" class="empty">
        {{ t('sidebarNoVaultHint') }}
      </p>

      <p v-else-if="tree.rootState.error" class="empty error">
        {{ tree.rootState.error }}
      </p>

      <template v-else-if="!filterInput.trim()">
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
        <p v-if="tree.rootState.loaded && tree.rootEntries.length === 0" class="empty">
          {{ t('welcomeRecentEmpty') }}
        </p>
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
