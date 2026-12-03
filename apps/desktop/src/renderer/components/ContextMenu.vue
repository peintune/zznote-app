<!--
  右键上下文菜单（UI-02 / UI-03）。

  自绘而非系统菜单：需要跟随鼠标位置、按目标类型增减项，系统菜单做不到。
  视觉上刻意贴近 macOS 原生菜单——浮层带 1px 描边 + 中等阴影，行高 24px，
  图标列固定宽度让文字左边界对齐（否则有无图标的项会参差）。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import type { MenuItem } from './context-menu-types';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{
  x: number;
  y: number;
  items: MenuItem[];
}>();

const emit = defineEmits<{ select: [key: string]; close: [] }>();

const root = ref<HTMLElement | null>(null);
const position = ref({ x: props.x, y: props.y });

const style = computed(() => ({
  left: `${position.value.x}px`,
  top: `${position.value.y}px`,
}));

function onGlobalPointerDown(event: PointerEvent): void {
  if (root.value && event.target instanceof Node && root.value.contains(event.target)) return;
  emit('close');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close');
}

onMounted(() => {
  // 菜单渲染出来后修正溢出：先按理想位置摆放，量完实际尺寸再夹回视口内。
  const element = root.value;
  if (element) {
    const rect = element.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 8;
    const maxY = window.innerHeight - rect.height - 8;
    position.value = {
      x: Math.max(8, Math.min(props.x, maxX)),
      y: Math.max(8, Math.min(props.y, maxY)),
    };
  }
  // 捕获阶段：菜单项自己的 click 先跑，再关菜单，不会误触底层元素。
  window.addEventListener('pointerdown', onGlobalPointerDown, true);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onGlobalPointerDown, true);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div ref="root" class="menu" :style="style" role="menu">
    <template v-for="item in items" :key="item.key">
      <div v-if="item.divider" class="divider" role="separator" />
      <button
        v-else
        class="item"
        :class="{ danger: item.danger }"
        role="menuitem"
        :disabled="item.disabled"
        @click="emit('select', item.key)"
      >
        <span class="icon">
          <ZzIcon v-if="item.icon" :name="item.icon" :size="13" />
        </span>
        <span class="label">{{ item.label }}</span>
        <span v-if="item.hint" class="hint">{{ item.hint }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.menu {
  position: fixed;
  z-index: 100;
  min-width: 196px;
  padding: 4px;
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  box-shadow: var(--zz-shadow-md);
  /* 菜单不该被划选 */
  user-select: none;
}

.item {
  width: 100%;
  height: 26px;
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
  padding: 0 6px 0 4px;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-primary);
  font-size: var(--zz-font-md);
  text-align: left;
}

.item:hover:not(:disabled),
.item:focus-visible {
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
}

.item:disabled {
  opacity: 0.5;
}

.item:hover .hint {
  color: var(--zz-text-inverse);
  opacity: 0.7;
}

/* 图标列定宽，带图标/不带图标的项文字左边界一致 */
.icon {
  width: 16px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  color: var(--zz-text-tertiary);
}

.item:hover .icon {
  color: inherit;
}

.item.danger {
  color: var(--zz-danger);
}

.item.danger .icon {
  color: inherit;
}

.item.danger:hover {
  /* 危险项 hover 不用品牌色：红底会读成「确认」，用户容易误点 */
  background: var(--zz-danger);
  color: var(--zz-text-inverse);
}

.divider {
  height: 1px;
  margin: 4px 2px;
  background: var(--zz-border-subtle);
}

.label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint {
  flex: 0 0 auto;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}
</style>
