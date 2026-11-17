<!--
  斜杠命令菜单（ED-04）。

  输入 `/` 后弹出，继续输入过滤；↑↓ 选择、回车执行、Esc 关闭。
  用 fixed 定位在光标附近，而不是挂在编辑器内——避免被 contenteditable 的
  富文本结构干扰（这也是 ProseMirror Suggestion 插件的常见做法）。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { filterCommands, groupCommands, GROUP_LABELS, type EditorCommand } from '@zznote/editor';

const props = defineProps<{
  /** 弹出位置（视口坐标）。 */
  x: number;
  y: number;
  /** 初始查询（`/` 之后已输入的字符）。 */
  query: string;
}>();

const emit = defineEmits<{
  select: [command: EditorCommand];
  close: [];
}>();

const keyword = ref(props.query);
const cursor = ref(0);
const root = ref<HTMLElement | null>(null);
const input = ref<HTMLInputElement | null>(null);

const filtered = computed(() => filterCommands(keyword.value));
const groups = computed(() => groupCommands(filtered.value));
const flat = computed(() => groups.value.flatMap((entry) => entry.commands));

/** 修正菜单溢出视口。 */
const style = ref({ left: `${props.x}px`, top: `${props.y}px` });

onMounted(async () => {
  await nextTick();
  const element = root.value;
  if (element) {
    const rect = element.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 12;
    const maxY = window.innerHeight - rect.height - 12;
    style.value = {
      left: `${Math.max(12, Math.min(props.x, maxX))}px`,
      top: `${Math.max(12, Math.min(props.y, maxY))}px`,
    };
  }
  input.value?.focus();
  window.addEventListener('pointerdown', onOutside, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onOutside, true);
});

function onOutside(event: PointerEvent): void {
  if (root.value && event.target instanceof Node && root.value.contains(event.target)) return;
  emit('close');
}

function move(delta: number): void {
  const total = flat.value.length;
  if (total === 0) return;
  cursor.value = (cursor.value + delta + total) % total;
}

function confirm(index = cursor.value): void {
  const command = flat.value[index];
  if (!command) return;
  emit('select', command);
}

function onKeydown(event: KeyboardEvent): void {
  switch (event.key) {
    case 'Escape':
      event.preventDefault();
      emit('close');
      break;
    case 'ArrowDown':
      event.preventDefault();
      move(1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      move(-1);
      break;
    case 'Enter':
      event.preventDefault();
      confirm();
      break;
    default:
      break;
  }
  // 阻止方向键冒泡到编辑器，否则光标会跟着动。
  event.stopPropagation();
}

/** 输入变化时把游标归零。 */
function onInput(): void {
  cursor.value = 0;
}
</script>

<template>
  <div ref="root" class="slash" :style="style" role="listbox">
    <input
      ref="input"
      v-model="keyword"
      class="slash-input"
      placeholder="输入命令…"
      @input="onInput"
      @keydown="onKeydown"
    />

    <div class="slash-list">
      <template v-for="entry in groups" :key="entry.group">
        <p class="slash-group">
          {{ GROUP_LABELS[entry.group] }}
        </p>
        <button
          v-for="command in entry.commands"
          :key="command.id"
          class="slash-item"
          :class="{ active: flat.indexOf(command) === cursor }"
          role="option"
          :aria-selected="flat.indexOf(command) === cursor"
          @click="confirm(flat.indexOf(command))"
        >
          <span class="slash-label">{{ command.label }}</span>
          <span v-if="command.slash" class="slash-hint">/{{ command.slash }}</span>
        </button>
      </template>

      <p v-if="flat.length === 0" class="slash-empty">没有匹配的命令</p>
    </div>
  </div>
</template>

<style scoped>
.slash {
  position: fixed;
  z-index: 150;
  width: 240px;
  max-height: 320px;
  display: flex;
  flex-direction: column;
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  box-shadow: var(--zz-shadow-md);
  overflow: hidden;
}

.slash-input {
  height: 30px;
  padding: 0 var(--zz-space-2);
  border: none;
  border-bottom: 1px solid var(--zz-border-subtle);
  background: transparent;
  color: var(--zz-text-primary);
  font-family: inherit;
  font-size: var(--zz-font-sm);
  outline: none;
}

.slash-list {
  flex: 1;
  overflow-y: auto;
  padding: var(--zz-space-1);
}

.slash-group {
  margin: var(--zz-space-1) var(--zz-space-1) 2px;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.slash-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
  padding: 4px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-primary);
  font-size: var(--zz-font-md);
  text-align: left;
}

.slash-item.active {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

.slash-label {
  flex: 1;
}

.slash-hint {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.slash-empty {
  margin: var(--zz-space-4) 0;
  text-align: center;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-tertiary);
}
</style>
