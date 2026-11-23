<!--
  编辑器状态栏（ED-02）。

  显示路径、保存状态、视图模式切换、查找入口。
  抽成组件是因为它和「编辑逻辑」无关，只消费状态；放在 NoteEditor 里会让后者超行数上限。
-->
<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import { useUiStore, type EditorMode } from '../stores/ui';
import ZzIcon from './ZzIcon.vue';

defineProps<{
  path: string | null;
  saving: boolean;
  dirty: boolean;
  error: string | null;
  alignToPaper: boolean;
}>();

const emit = defineEmits<{ toggleFind: []; save: [] }>();

const ui = useUiStore();

const MODES: { key: EditorMode; label: string; title: string }[] = [
  { key: 'wysiwyg', label: '所见即所得', title: '直接像文档一样编辑（推荐）' },
  { key: 'source', label: '源码', title: '直接编辑 Markdown 原文' },
  { key: 'split', label: '分栏', title: '左边源码，右边实时预览' },
];
</script>

<template>
  <div class="statusbar" :class="{ 'paper-width': alignToPaper }">
    <span class="path" :title="path ?? ''">{{ path }}</span>

    <div class="right">
      <span v-if="error" class="error">{{ error }}</span>
      <span v-else-if="saving" class="state">{{ t('editorSaving') }}</span>
      <span v-else-if="dirty" class="state dirty">{{ t('editorUnsaved') }}</span>
      <span v-else class="state">{{ t('editorSaved') }}</span>

      <div class="modes">
        <button
          v-for="item in MODES"
          :key="item.key"
          :class="{ active: ui.editorMode === item.key }"
          :title="item.title"
          :aria-pressed="ui.editorMode === item.key"
          @click="ui.editorMode = item.key"
        >
          {{ item.label }}
        </button>
      </div>

      <button class="icon-button" :title="t('findPlaceholder')" @click="emit('toggleFind')">
        <ZzIcon name="search" :size="18" />
      </button>
      <button class="icon-button" :title="t('editorSave')" @click="emit('save')">
        <ZzIcon name="save" :size="18" />
      </button>

      <!--
        右侧面板开关（UI-05）。
        上一轮清空标题栏时把面板的唯一入口一起删了，大纲/反链/标签/属性四个面板
        从此打不开——只有设置页一个 checkbox 能开。放这里是因为它与「查看/保存」
        同属「当前笔记的操作」，用户找视图开关时会看这一行。
      -->
      <button
        class="icon-button panel-toggle"
        :title="t('layoutPanelToggle')"
        :aria-pressed="ui.panelVisible"
        @click="ui.togglePanel()"
      >
        <ZzIcon name="panel" :size="18" />
        <span>{{ t('workspaceNoteDetails') }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.statusbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--zz-space-3);
  min-height: var(--zz-statusbar-height);
  padding: 0 var(--zz-space-4);
  background: var(--zz-bg-surface);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}
.statusbar.paper-width {
  align-self: center;
  width: min(var(--note-paper-width), calc(100% - 2 * var(--note-paper-gutter)));
  box-sizing: border-box;
}

.path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.right {
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
  flex: 0 0 auto;
}

.state {
  flex: 0 0 auto;
}

.state.dirty {
  color: var(--zz-warning);
}

.error {
  color: var(--zz-danger);
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.modes {
  display: inline-flex;
  padding: 1px;
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-canvas);
}

.modes button {
  min-height: 32px;
  padding: 4px 8px;
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.modes button.active {
  background: var(--zz-bg-surface);
  color: var(--zz-brand);
  font-weight: 600;
}

.icon-button {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-secondary);
}

.icon-button[aria-pressed='true'] {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

.icon-button:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.panel-toggle span {
  display: none;
}

@container note-editor (min-width: 560px) {
  .panel-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    width: auto;
    padding-inline: var(--zz-space-2);
  }

  .panel-toggle span {
    display: inline;
  }
}

@container note-editor (max-width: 420px) {
  .statusbar {
    flex-wrap: wrap;
    gap: 0;
    padding: var(--zz-space-1) var(--zz-space-2);
  }

  .path {
    flex: 0 0 100%;
  }

  .right {
    flex: 1 1 100%;
    flex-wrap: wrap;
    gap: var(--zz-space-1);
  }
}
</style>
