<!-- UI-08: 阅读工作台、独立问答纸页与按空间暂时收起的导航。 -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { useTreeStore } from '../stores/tree';
import { useUiStore } from '../stores/ui';
import { useFilesStore } from '../stores/files';
import { useNotes } from '../composables/useNotes';
import { useRefreshOnFocus } from '../composables/useRefreshOnFocus';
import { useNoteOpen } from '../composables/useNoteOpen';
import { createShortcutHandler } from '../composables/useShortcuts';
import { useVaultStore } from '../stores/vault';
import AiAccountCenter from './AiAccountCenter.vue';
import AppPanel from './AppPanel.vue';
import AskSidebar from './AskSidebar.vue';
import AppSidebar from './AppSidebar.vue';
import AppTabBar from './AppTabBar.vue';
import AppTitleBar from './AppTitleBar.vue';
import ExportDialog from './ExportDialog.vue';
import HistoryDialog from './HistoryDialog.vue';
import FileViewer from './FileViewer.vue';
import ImportWizard from './ImportWizard.vue';
import NoteEditor from './NoteEditor.vue';
import QuickSearch from './QuickSearch.vue';
import RenameConfirm from './RenameConfirm.vue';
import SettingsView from './SettingsView.vue';
import UnsavedConfirm from './UnsavedConfirm.vue';
import TelemetryFirstRun from './TelemetryFirstRun.vue';
import WelcomeView from './WelcomeView.vue';
import ZzIcon from './ZzIcon.vue';

const ui = useUiStore();
const vault = useVaultStore();
const tree = useTreeStore();
const files = useFilesStore();

const showSettings = ref(false);
const settingsInitial = ref<'ai' | 'appearance'>('appearance');
const askOpen = computed(() => ui.askVisible && !showSettings.value);
const sidebarFits = computed(
  () => !askOpen.value || ui.viewportWidth - ui.sidebarWidth - ui.renderedAskWidth >= 360,
);
const panelFits = computed(() => {
  if (!askOpen.value) return true;
  const leftWidth = ui.sidebarVisible && sidebarFits.value ? ui.sidebarWidth : 0;
  return ui.viewportWidth - leftWidth - ui.renderedAskWidth >= 300 + 180;
});
const editorRef = ref<InstanceType<typeof NoteEditor> | null>(null);
const searchMode = ref<'files' | 'full' | null>(null);
/** 导入向导是否打开（IMP-01）。 */
const showImport = ref(false);
/** 导出对话框的路径列表；`null` 表示关闭（EXP-01）。 */
const exportPaths = ref<string[] | null>(null);

/**
 * Markdown 走编辑器，其它类型走查看器。
 * 非 Markdown 文件走查看器中的编辑器。
 */
const isMarkdown = computed(() => {
  const path = vault.activePath;
  if (!path) return true;
  return /\.(md|markdown|mdx)$/i.test(path);
});

onMounted(async () => {
  await vault.refresh();
  /*
    恢复上次打开的标签（UI-06）。
    `restoreSession` 内部会校验路径是否还存在——笔记可能被外部删除或改名，
    直接打开会让编辑器报 FILE_NOT_FOUND。

    恢复后要 `tree.reveal`：标签恢复了但左侧树停在收拢状态的话，
    用户看到的是「编辑器里有内容、树里找不到这篇」，反而更困惑。
  */
  const restored = await vault.restoreSession();
  if (restored > 0) {
    await tree.load('');
    if (vault.activePath) await tree.reveal(vault.activePath);
  }
  window.addEventListener('keydown', onGlobalKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown);
});

/**
 * 全局快捷键：实现在 composables/useShortcuts.ts（八个分支，60 行）。
 * 这里只把「外壳能做」的动作注进去。
 */
const onGlobalKeydown = createShortcutHandler({
  openQuickSearch: () => (searchMode.value = 'files'),
  openFullSearch: () => (searchMode.value = 'full'),
  toggleAsk,
  openSettings: () => (showSettings.value = true),
  openImport: () => (showImport.value = true),
  openHistory: () => {
    if (vault.activePath) notes.historyOpen.value = true;
  },
  openDaily: () => void notes.openDaily(),
  exportCurrent: () => vault.activePath,
  onExport: (path) => (exportPaths.value = [path]),
});

/**
 * 打开/关闭笔记（含未保存拦截，实现见 composables/useNoteOpen.ts）。
 *
 * 「必须先过拦截」这个约束需要一个唯一收口点——散在组件里容易被新调用方
 * 绕过，上一版丢内容正是这么来的。
 */
const {
  unsaved,
  open: openPath,
  close: closePath,
} = useNoteOpen({
  closeSettings: () => (showSettings.value = false),
  // 只有编辑器知道怎么把 WYSIWYG 序列化回 Markdown。
  saveActive: () => editorRef.value?.save() ?? Promise.resolve(),
});

/** 侧栏输入框回车：带着问题打开面板（AI-10）。 */
function toggleAsk(): void {
  if (showSettings.value) {
    showSettings.value = false;
    ui.askVisible = true;
  } else ui.askVisible = !ui.askVisible;
}

function onPanelOpen(relPath: string, line?: number): void {
  openPath(relPath);
  if (line !== undefined) {
    // 等编辑区把新笔记装进去再跳，否则跳的是上一篇的坐标。
    void nextTick(() => editorRef.value?.gotoLine(line));
  }
}

/**
 * ED-06 的三件事（今日日记 / 快速记录 / 从模板新建）在 composable 里，
 * 外壳只负责把「打开笔记」与「刷树」这两个能力注进去。
 */
useRefreshOnFocus({ hasVault: () => vault.hasVault, reloadRoot: () => tree.load('', true) });

const notes = useNotes({
  open: (relPath) => openPath(relPath),
  refresh: () => tree.reload(),
  gotoOffset: (offset) => editorRef.value?.gotoOffset(offset),
});

/**
 * 恢复历史后重载当前笔记（ED-06）。
 *
 * 磁盘上的内容已经变了，但编辑器里还是旧文本；不重载的话用户一保存
 * 就会把刚恢复的内容又覆盖回去——这正是「恢复」类操作最经典的坑。
 */
async function onHistoryRestored(): Promise<void> {
  const path = vault.activePath;
  if (!path) return;
  // 编辑器里现在是「恢复前」的文本，必须重读磁盘，否则用户一保存又把恢复的内容盖回去。
  vault.setDirty(path, false);
  await editorRef.value?.reload();
}

async function openVault(): Promise<void> {
  const picked = await window.zz.app.pickDirectory({ title: t('vaultOpen') });
  if (!picked.ok || !picked.data.path) return;
  const ok = await vault.open(picked.data.path);
  if (ok) await tree.load('');
}
</script>

<template>
  <div class="shell">
    <AiAccountCenter
      @settings="
        settingsInitial = 'ai';
        showSettings = true;
      "
    />
    <TelemetryFirstRun />
    <AppTitleBar :ask-open="askOpen" @ask="toggleAsk" />

    <QuickSearch
      v-if="searchMode"
      :initial-mode="searchMode"
      @open="openPath"
      @close="searchMode = null"
    />

    <ImportWizard v-if="showImport" @close="showImport = false" />

    <ExportDialog v-if="exportPaths" :paths="exportPaths" @close="exportPaths = null" />

    <HistoryDialog
      v-if="notes.historyOpen.value"
      @close="notes.historyOpen.value = false"
      @restored="onHistoryRestored"
    />

    <RenameConfirm
      v-if="files.pendingRename"
      :from="files.pendingRename.from"
      :to="files.pendingRename.to"
      :edits="files.pendingRename.edits"
      @confirm="files.confirmRename()"
      @cancel="files.cancelRename()"
    />

    <!-- 未保存拦截（UI-07）：关标签/切笔记前挡住会丢内容的动作。 -->
    <UnsavedConfirm
      v-if="unsaved.pending.value"
      :title="unsaved.pending.value.title"
      :file-name="unsaved.pending.value.fileName"
      @save="unsaved.save"
      @discard="unsaved.discard"
      @cancel="unsaved.cancel"
    />

    <div
      class="body"
      :class="{ 'ask-open': askOpen }"
      :style="{ '--zz-ask-width': `${ui.renderedAskWidth}px` }"
    >
      <AppSidebar
        v-show="ui.sidebarVisible && sidebarFits && !showSettings"
        @open="openPath"
        @search="searchMode = 'files'"
        @import="showImport = true"
        @daily="notes.openDaily"
        @capture="notes.capture"
        @history="notes.historyOpen.value = vault.activePath !== null"
        @settings="showSettings = true"
        @open-vault="openVault"
      />

      <!--
        侧栏收起后，左下角浮出「打开侧栏」按钮（UI-04）。
        原来这个开关在标题栏左上角，被 macOS 的红黄绿压住；移到这里后
        它正好出现在侧栏本该出现的位置，点一下原地展开。
      -->
      <button
        v-if="(!ui.sidebarVisible || !sidebarFits) && !showSettings"
        class="sidebar-fab zz-no-drag"
        :title="t('layoutSidebarShow')"
        @click="
          ui.sidebarVisible = true;
          if (!sidebarFits) ui.askVisible = false;
        "
      >
        <ZzIcon name="sidebar" :size="15" />
      </button>

      <main v-if="showSettings" class="main">
        <SettingsView
          :initial="settingsInitial"
          @back="
            showSettings = false;
            settingsInitial = 'appearance';
          "
        />
      </main>

      <main v-show="!showSettings" class="main">
        <WelcomeView v-if="!vault.hasVault" @open-vault="openVault" />

        <template v-else>
          <AppTabBar @open="openPath" @close="closePath" />
          <div class="content">
            <NoteEditor v-if="isMarkdown" ref="editorRef" />
            <FileViewer v-else />
            <AppPanel
              v-if="ui.panelVisible && isMarkdown && vault.activePath"
              v-show="panelFits"
              @goto="editorRef?.gotoLine($event)"
              @open="onPanelOpen"
            />
          </div>
        </template>
      </main>

      <AskSidebar
        v-show="askOpen"
        :visible="askOpen"
        @settings="
          settingsInitial = 'ai';
          showSettings = true;
        "
        :width="ui.renderedAskWidth"
        @close="ui.askVisible = false"
        @open="onPanelOpen"
      />
    </div>
  </div>
</template>

<style scoped src="../styles/shell.css"></style>
