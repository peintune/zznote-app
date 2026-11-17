<!--
  双链联想弹层（ED-05）。

  输入 `[[` 后弹出，继续输入过滤；↑↓ 选择、回车插入、Tab 也是插入、Esc 关闭。
  和后端查询解耦：候选只请求一次（`open` 时拉全库文件名），之后过滤全在本地，
  这样「联想低于 100ms」不依赖索引 IPC 的往返延迟。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { suggest, type SuggestItem } from '@zznote/editor';

const props = defineProps<{
  /** 弹出位置（视口坐标）。 */
  x: number;
  y: number;
  /** 已输入的部分（`[[` 之后）。 */
  query: string;
  /** 候选（全库笔记名）。 */
  candidates: { value: string; label: string; detail?: string }[];
}>();

const emit = defineEmits<{
  select: [value: string];
  close: [];
}>();

const keyword = ref(props.query);
const cursor = ref(0);
const root = ref<HTMLElement | null>(null);
const input = ref<HTMLInputElement | null>(null);

/**
 * 本地过滤。
 *
 * `allowCreate: true`：输一个不存在的名字时给一条「新建」，
 * 用户不必先退出菜单、手动把光标移出 `[[` 再补名字。
 */
const items = computed<SuggestItem[]>(() =>
  suggest(props.candidates, keyword.value, { allowCreate: true, limit: 12 }),
);

const style = ref({ left: `${props.x}px`, top: `${props.y}px` });

onMounted(async () => {
  await nextTick();
  const element = root.value;
  if (element) {
    const rect = element.getBoundingClientRect();
    style.value = {
      left: `${Math.max(12, Math.min(props.x, window.innerWidth - rect.width - 12))}px`,
      top: `${Math.max(12, Math.min(props.y, window.innerHeight - rect.height - 12))}px`,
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
  const total = items.value.length;
  if (total === 0) return;
  cursor.value = (cursor.value + delta + total) % total;
}

function confirm(index = cursor.value): void {
  const item = items.value[index];
  if (!item) return;
  emit('select', item.value);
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
    case 'Tab':
      event.preventDefault();
      confirm();
      break;
    default:
      break;
  }
}

/** 渲染一条候选，命中区间用 `<mark>` 高亮。 */
function segments(item: SuggestItem): { text: string; hit: boolean }[] {
  const chars = Array.from(item.label);
  const flags = new Array<boolean>(chars.length).fill(false);
  for (const range of item.ranges) {
    for (let i = range.start; i < range.end && i < chars.length; i += 1) flags[i] = true;
  }

  const out: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const last = out[out.length - 1];
    if (last && last.hit === flags[i]) last.text += chars[i];
    else out.push({ text: chars[i]!, hit: flags[i]! });
  }
  return out;
}
</script>

<template>
  <div ref="root" class="zz-link-menu" :style="style" @keydown="onKeydown">
    <input
      ref="input"
      v-model="keyword"
      class="search"
      placeholder="搜索笔记…"
      spellcheck="false"
      @input="cursor = 0"
    />
    <ul>
      <li
        v-for="(item, index) in items"
        :key="item.value"
        :class="{ active: index === cursor }"
        @mouseenter="cursor = index"
        @mousedown.prevent="confirm(index)"
      >
        <span class="label">
          <template v-for="(segment, part) in segments(item)" :key="part">
            <mark v-if="segment.hit">{{ segment.text }}</mark>
            <template v-else>{{ segment.text }}</template>
          </template>
        </span>
        <span v-if="item.detail" class="detail">{{ item.detail }}</span>
      </li>
    </ul>
    <p v-if="items.length === 0" class="empty">没有匹配的笔记</p>
  </div>
</template>

<style scoped>
.zz-link-menu {
  position: fixed;
  z-index: 60;
  width: 280px;
  max-height: 320px;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-elevated, var(--zz-bg-surface));
  border: 1px solid var(--zz-border-subtle);
  border-radius: var(--zz-radius-md);
  box-shadow: 0 8px 24px rgb(0 0 0 / 18%);
  overflow: hidden;
}

.search {
  margin: 6px;
  padding: 4px 8px;
  font-size: var(--zz-font-sm);
  background: var(--zz-bg-app);
  border: 1px solid var(--zz-border-subtle);
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-primary);
}

ul {
  margin: 0;
  padding: 0 4px 4px;
  list-style: none;
  overflow-y: auto;
}

li {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 5px 8px;
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-md);
  color: var(--zz-text-secondary);
  cursor: pointer;
}

li.active {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

mark {
  background: transparent;
  color: var(--zz-brand);
  font-weight: 600;
}

.detail {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40%;
}

.empty {
  margin: 0;
  padding: 8px;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-tertiary);
  text-align: center;
}
</style>
