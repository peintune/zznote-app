<!--
  轻量弹出菜单（UI-03）。

  与 `ContextMenu.vue` 的区别：那个跟随鼠标坐标（右键场景），这个挂在按钮上
  向上/向下弹（工具条场景）。两者都是自绘——系统菜单无法带勾选态与图标列。

  只做一件事：把 items 铺成一列，点外部关闭，Esc 关闭，方向键不处理
  （这些菜单项都是鼠标可点的小工具菜单，加键盘导航收益很低）。
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

import type { PopMenuItem } from './pop-menu-types';
import ZzIcon from './ZzIcon.vue';

const props = withDefaults(
  defineProps<{
    items: PopMenuItem[];
    /** 向上弹（贴底部的按钮都用 up）。 */
    direction?: 'up' | 'down';
  }>(),
  { direction: 'down' },
);

const emit = defineEmits<{ select: [key: string]; close: [] }>();

const root = ref<HTMLElement | null>(null);

function onGlobalPointerDown(event: PointerEvent): void {
  if (root.value && event.target instanceof Node && root.value.contains(event.target)) return;
  emit('close');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close');
}

onMounted(() => {
  window.addEventListener('pointerdown', onGlobalPointerDown, true);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onGlobalPointerDown, true);
  window.removeEventListener('keydown', onKeydown);
});

function pick(item: PopMenuItem): void {
  if (item.disabled || item.divider) return;
  emit('select', item.key);
}
</script>

<template>
  <div ref="root" class="pop" :class="props.direction" role="menu">
    <template v-for="item in items" :key="item.key">
      <div v-if="item.divider" class="divider" role="separator" />
      <button
        v-else
        class="item"
        :class="{ danger: item.danger, disabled: item.disabled }"
        :disabled="item.disabled"
        role="menuitem"
        @click="pick(item)"
      >
        <span class="icon">
          <ZzIcon v-if="item.icon" :name="item.icon" :size="13" />
        </span>
        <span class="label">{{ item.label }}</span>
        <ZzIcon v-if="item.checked" name="check" :size="12" class="check" />
      </button>
    </template>
  </div>
</template>

<style scoped>
.pop {
  position: absolute;
  z-index: 90;
  min-width: 200px;
  max-width: 320px;
  padding: 4px;
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  box-shadow: var(--zz-shadow-md);
  user-select: none;
}

/* 贴边定位：左对齐按钮、向上/向下弹出 */
.pop.down {
  top: calc(100% + 6px);
  left: 0;
}

.pop.up {
  bottom: calc(100% + 6px);
  left: 0;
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

.item:hover:not(.disabled) {
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
}

.item:hover:not(.disabled) .icon,
.item:hover:not(.disabled) .check {
  color: inherit;
}

.item.disabled {
  color: var(--zz-text-tertiary);
  opacity: 0.6;
}

.item.danger {
  color: var(--zz-danger);
}

.icon {
  width: 16px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  color: var(--zz-text-tertiary);
}

.check {
  flex: 0 0 auto;
  color: var(--zz-brand);
}

.label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.divider {
  height: 1px;
  margin: 4px 2px;
  background: var(--zz-border-subtle);
}
</style>
