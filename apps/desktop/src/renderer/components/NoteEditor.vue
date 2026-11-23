<!--
  笔记区（ED-02）。

  三种视图：
  - wysiwyg：Tiptap 所见即所得
  - source：纯 Markdown 源码（textarea，等宽）
  - split：左源码右预览

  数据流（关键）：
  1. 打开 → `vault.readFile` 拿到原文 → `bridge.load(markdown)` 建保真会话
  2. 编辑器 update → `bridge.syncFromEditor(editor)` 只把变动块标脏
  3. 保存 → `bridge.toMarkdown()` 输出（未编辑块仍是原文切片）→ `vault.writeFile`
  4. 源码/分栏模式下用户直接改的是 Markdown 原文，保存时原样写入
-->
<script setup lang="ts">
import { docFromMarkdown, emptyDoc, type TiptapDoc } from '@zznote/editor';
import { computed, ref, watch } from 'vue';

import { useEditorBridge } from '../composables/useEditorBridge';
import { useSourceJump } from '../composables/useSourceJump';
import { useSplitSync } from '../composables/useSplitSync';
import { t } from '../i18n/zh-CN';
import { shouldWriteDirty } from '../lib/dirty-owner';
import { errorText, unwrap } from '../lib/ipc';
import { plainVersion } from '../lib/ipc-payload';
import { useUiStore } from '../stores/ui';
import { useVaultStore } from '../stores/vault';
import EditorPlaceholder from './EditorPlaceholder.vue';
import EditorStatusBar from './EditorStatusBar.vue';
import FindReplace from './FindReplace.vue';
import SourceView from './SourceView.vue';
import TiptapEditor from './TiptapEditor.vue';

const vault = useVaultStore();
const ui = useUiStore();

const bridge = useEditorBridge();

const content = ref('');
const original = ref('');
const version = ref<null | { hash: string; mtimeMs: number; size: number }>(null);
const loading = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);
const editorDoc = ref<TiptapDoc>(emptyDoc());
const sourceRef = ref<InstanceType<typeof SourceView> | null>(null);
const editorRef = ref<InstanceType<typeof TiptapEditor> | null>(null);
const showFind = ref(false);

const hasNote = computed(() => vault.activePath !== null);
const mode = computed(() => ui.editorMode);
const dirty = computed(() => content.value !== original.value);

/**
 * 当前这份内容属于哪个路径（UI-07）。
 *
 * 用来分辨「这次 dirty 变化属于哪篇笔记」。`activePath` 是同步变的，
 * 而 `load()` 是异步的，两者在切换瞬间会短暂不一致。
 */
const dirtyOwner = ref<string | null>(null);

/** 读取当前标签对应的笔记。 */
async function load(relPath: string | null): Promise<void> {
  error.value = null;
  if (!relPath) {
    content.value = '';
    original.value = '';
    version.value = null;
    bridge.reset();
    editorDoc.value = emptyDoc();
    return;
  }

  loading.value = true;
  // owner 提前对齐：`watch(dirty)` 在加载中会因为 loading 而跳过，
  // 这里同步一次是为了让后面的 finally 能对上路径。
  dirtyOwner.value = relPath;
  try {
    const data = await unwrap(window.zz.vault.readFile({ relPath }));
    content.value = data.content;
    original.value = data.content;
    version.value = data.version;
    bridge.load(data.content);
    editorDoc.value = docFromMarkdown(data.content);
  } catch (caught) {
    error.value = errorText(caught);
    content.value = '';
    original.value = '';
  } finally {
    loading.value = false;
    // 加载完成后主动对齐一次标签的脏标记。
    //
    // 上面的 watch 在 loading 期间会跳过所有 dirty 变化，所以「加载完成」
    // 这个时刻的最终状态必须在这里补写一次——否则上一篇残留下来的
    // 脏标记会永远留在新标签上。
    const path = vault.activePath;
    if (path === relPath) vault.setDirty(path, dirty.value);
  }
}

/** 保存。 */
async function save(): Promise<void> {
  const relPath = vault.activePath;
  if (!relPath || !dirty.value || saving.value) return;

  saving.value = true;
  error.value = null;
  try {
    const next = mode.value === 'wysiwyg' ? (bridge.toMarkdown() ?? content.value) : content.value;

    const data = await unwrap(
      window.zz.vault.writeFile({
        relPath,
        content: next,
        // `version.value` 是 Vue 的 Proxy，结构化克隆会抛 DataCloneError；
        // 必须解包成普通对象再交给 IPC（见 lib/ipc-payload.ts）。
        expected: plainVersion(version.value),
      }),
    );
    version.value = data.version;
    content.value = next;
    original.value = next;
    bridge.markSaved(next);
    vault.setDirty(relPath, false);
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    saving.value = false;
  }
}

/** Tiptap 变更：同步进会话，并把 Markdown 反映到 content 供状态栏判断脏。 */
function onEditorUpdate(): void {
  const editor = editorRef.value?.editor;
  if (!editor) return;
  bridge.syncFromEditor(editor);
  const next = bridge.toMarkdown();
  if (next !== null) {
    // 分栏下 content 又会被推回编辑器，必须标记这次改动来自编辑器，
    // 否则 watcher 会把刚打出来的字重新灌进 Tiptap（光标跳到开头）。
    if (next !== content.value) markEditorOrigin();
    content.value = next;
  }
}

/** 切到源码/分栏：把当前 WYSIWYG 内容落成 Markdown。 */
function syncSourceFromEditor(): void {
  const next = bridge.toMarkdown();
  if (next !== null && next !== content.value) {
    markEditorOrigin();
    content.value = next;
  }
}

/** 从源码切回 WYSIWYG：按 Markdown 原文重建文档。 */
function rebuildDocFromSource(): void {
  editorDoc.value = docFromMarkdown(content.value);
  bridge.load(content.value);
}

const { markEditorOrigin } = useSplitSync({
  content,
  mode,
  rebuild: rebuildDocFromSource,
  pullFromEditor: syncSourceFromEditor,
});

watch(
  () => vault.activePath,
  (next) => {
    void load(next);
  },
  { immediate: true },
);

/**
 * 把「是否脏」同步到标签（UI-07 修）。
 *
 * 这里有**切换时的竞态**：`activePath` 是同步变的，而 `load()` 是异步的，
 * 两者短暂不一致时会把上一篇的脏标记记到新笔记头上。
 * 判断规则抽在 `lib/dirty-owner.ts`（含原因与实测表现，可单测），
 * 这里只负责传值。
 */
watch(dirty, (value) => {
  const path = vault.activePath;
  const writable = shouldWriteDirty({
    activePath: path,
    owner: dirtyOwner.value,
    loading: loading.value,
  });
  if (writable && path) vault.setDirty(path, value);
});

/**
 * 编辑器内的局部快捷键。
 *
 * Cmd+S 保存、Cmd+F 查找。两者都 `preventDefault`——不拦的话 Cmd+F 会
 * 触发 Chromium 自带的页面内搜索（搜不到 Tiptap 的虚拟 DOM 内容）。
 * 其它快捷键（Cmd+P/Cmd+Shift+F/Cmd+,）由 `AppShell` 的全局监听处理。
 */
function onKeydown(event: KeyboardEvent): void {
  if (!(event.metaKey || event.ctrlKey)) return;
  const key = event.key.toLowerCase();
  if (key === 's') {
    event.preventDefault();
    void save();
  } else if (key === 'f') {
    event.preventDefault();
    showFind.value = true;
  }
}

// ---- 查找替换与大纲跳转 ----
// 实现在 composables/useSourceJump.ts（四个函数共同处理「WYSIWYG 下先切源码」）。
const { revealOffset, gotoLine, gotoOffset, applyReplace } = useSourceJump({
  sourceRef,
  setContent: (next) => (content.value = next),
  rebuild: rebuildDocFromSource,
  isWysiwyg: () => mode.value === 'wysiwyg',
});

/**
 * 从磁盘重新载入当前笔记（ED-06 历史恢复后用）。
 *
 * 单独暴露而不是让调用方切标签：切换标签会重建编辑器实例、丢失滚动位置。
 * 这里只重读文件与保真会话，位置由编辑器自己保持。
 */
function reload(): Promise<void> {
  return load(vault.activePath);
}

/**
 * 对外暴露的保存入口（UI-07）。
 *
 * 未保存拦截需要「先保存再关闭」，而这个能力只有编辑器有
 * （WYSIWYG 内容要通过 `bridge.toMarkdown()` 序列化）。`save()` 已经在
 * 内部处理了「没有改动就跳过」与错误展示，直接用即可。
 */
defineExpose({ gotoLine, gotoOffset, reload, save });
</script>

<template>
  <div class="editor" @keydown="onKeydown">
    <EditorPlaceholder
      v-if="!hasNote"
      :title="t('editorEmptyTitle')"
      :hint="t('editorEmptyHint')"
    />

    <template v-else>
      <EditorStatusBar
        :align-to-paper="mode === 'wysiwyg'"
        :path="vault.activePath"
        :saving="saving"
        :dirty="dirty"
        :error="error"
        @toggle-find="showFind = !showFind"
        @save="save"
      />

      <EditorPlaceholder v-if="loading" :hint="t('editorLoading')" />

      <div v-else class="surface" :class="{ split: mode === 'split' }">
        <!--
          分栏顺序：左源码、右预览（UI-04 修正）。
          原来模板里 Tiptap 在前，实际渲染成「左预览右源码」，与手册 04 的
          「左源码右预览」相反；用户在右边改 Markdown 时也看不出左边在动。
          用 CSS 顺序而不是调换模板：Tiptap 实例的重建成本高，换模式就销毁
          重建会丢 undo 栈。
        -->
        <SourceView v-if="mode !== 'wysiwyg'" ref="sourceRef" v-model="content" />

        <TiptapEditor
          v-if="mode !== 'source'"
          ref="editorRef"
          :doc="editorDoc"
          @update="onEditorUpdate"
        />

        <FindReplace
          v-if="showFind"
          :source="content"
          @close="showFind = false"
          @replace="applyReplace"
          @reveal="revealOffset"
        />
      </div>
    </template>
  </div>
</template>

<style scoped src="../styles/note-editor.css"></style>
