<!--
  递归文件树节点（UI-02）。

  交互：
  - 单击目录展开/收起（懒加载），单击文件打开；
  - 双击文件进入内联重命名；
  - 右键弹上下文菜单（由父级 AppSidebar 统一渲染，避免每个节点一个菜单实例）；
  - 拖拽文件/目录到目录上完成移动（拖到自己或自己的子目录会被拒绝）。
-->
<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue';

import { useFilesStore } from '../stores/files';
import { useTreeStore, type TreeEntry } from '../stores/tree';
import { fileVisual } from '../lib/file-types';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{
  entry: TreeEntry;
  depth: number;
  activePath: string | null;
}>();

const emit = defineEmits<{
  open: [path: string];
  context: [payload: { entry: TreeEntry; x: number; y: number }];
  moved: [payload: { from: string; toDir: string }];
}>();

// 递归组件必须显式声明 name，否则 <FileTreeNode> 自引用在打包后解析不到。
defineOptions({ name: 'FileTreeNode' });

const tree = useTreeStore();
const files = useFilesStore();

const expanded = computed(() => tree.isExpanded(props.entry.path));
const isDir = computed(() => props.entry.kind === 'directory');
const loading = computed(() => tree.isLoading(props.entry.path));
const children = computed(() => tree.childrenOf(props.entry.path));
const active = computed(() => props.activePath === props.entry.path);
const renaming = computed(() => files.renaming === props.entry.path);

/**
 * 文件类型图标与颜色（UI-04）。
 *
 * 目录不走 `fileVisual`：目录只有「展开/收起」两种形态，形状本身就带信息，
 * 再上色反而和里面的文件抢视觉。
 */
const visual = computed(() => fileVisual(props.entry.name));
const iconName = computed(() => {
  if (isDir.value) return expanded.value ? 'folder-open' : 'folder';
  return visual.value.icon;
});
const iconColor = computed(() => (isDir.value ? undefined : `var(${visual.value.colorVar})`));

const renameInput = ref<HTMLInputElement | null>(null);
const dragOver = ref(false);
const childrenId = useId();

function onClick(): void {
  if (renaming.value) return;
  if (isDir.value) void tree.toggle(props.entry.path);
  else emit('open', props.entry.path);
}

function onDblClick(): void {
  if (isDir.value) return;
  files.renaming = props.entry.path;
  void nextTick(() => {
    renameInput.value?.focus();
    renameInput.value?.select();
  });
}

function onContextMenu(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  emit('context', { entry: props.entry, x: event.clientX, y: event.clientY });
}

async function commitRename(event: Event): Promise<void> {
  const value = (event.target as HTMLInputElement).value;
  await files.rename(props.entry.path, value);
}

function cancelRename(): void {
  files.renaming = null;
}

// ---- 拖拽 ----

function onDragStart(event: DragEvent): void {
  event.dataTransfer?.setData('text/zznote-path', props.entry.path);
  // 同时写 text/plain，方便将来拖到外部应用（如 Finder）。
  event.dataTransfer?.setData('text/plain', props.entry.path);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function onDragOver(event: DragEvent): void {
  // 只有目录能作为落点。
  if (!isDir.value) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  dragOver.value = true;
}

function onDragLeave(): void {
  dragOver.value = false;
}

function onDrop(event: DragEvent): void {
  dragOver.value = false;
  if (!isDir.value) return;
  event.preventDefault();
  event.stopPropagation();

  const from = event.dataTransfer?.getData('text/zznote-path');
  if (!from) return;
  // 不能把目录拖到它自己或它的子目录里。
  if (from === props.entry.path || props.entry.path.startsWith(`${from}/`)) return;
  emit('moved', { from, toDir: props.entry.path });
}

/** 键盘：Enter/空格切换，F2 重命名，Cmd+Delete 删除。 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    return onClick();
  }
  if (event.key === 'F2' && !isDir.value) {
    event.preventDefault();
    return onDblClick();
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && event.metaKey) {
    event.preventDefault();
    void files.remove(props.entry.path);
  }
}
</script>

<template>
  <div class="node" role="none">
    <div
      class="row"
      :class="{ active, 'drag-over': dragOver }"
      :style="{ paddingLeft: `${depth * 14 + 6}px` }"
      :tabindex="0"
      :draggable="!renaming"
      :data-path="entry.path"
      role="treeitem"
      :aria-expanded="isDir ? expanded : undefined"
      :aria-current="active ? 'true' : undefined"
      :aria-level="depth + 1"
      :aria-owns="isDir && expanded ? childrenId : undefined"
      @click="onClick"
      @dblclick="onDblClick"
      @contextmenu="onContextMenu"
      @keydown="onKeydown"
      @dragstart="onDragStart"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <span v-if="isDir" class="chevron" :class="{ open: expanded }">
        <ZzIcon name="chevron" :size="12" />
      </span>
      <span v-else class="chevron placeholder" />

      <ZzIcon
        :name="iconName"
        :size="16"
        class="type-icon"
        :class="{ 'type-icon-folder': isDir }"
        :style="{ color: iconColor }"
      />

      <input
        v-if="renaming"
        ref="renameInput"
        class="rename-input"
        :value="entry.name"
        @click.stop
        @blur="commitRename"
        @keydown.enter.stop="commitRename"
        @keydown.esc.stop="cancelRename"
      />
      <span v-else class="label" :title="entry.path">{{ entry.name }}</span>

      <span v-if="loading" class="spinner" />
    </div>

    <div v-if="isDir && expanded" :id="childrenId" role="group">
      <FileTreeNode
        v-for="child in children"
        :key="child.path"
        :entry="child"
        :depth="depth + 1"
        :active-path="activePath"
        @open="emit('open', $event)"
        @context="emit('context', $event)"
        @moved="emit('moved', $event)"
      />
    </div>
  </div>
</template>

<style scoped src="../styles/tree-node.css"></style>
