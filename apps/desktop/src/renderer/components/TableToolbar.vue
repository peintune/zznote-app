<!--
  表格工具条（ED-07）。

  光标进入表格时浮在整张表的上方，提供增删行列、切换表头、删除表格。
  Tab 跳格、末格 Tab 自动加一行（Tiptap 自带）只能加行，不能加列，也不能在上方插入，
  所以需要一个看得见的入口。

  用 `mousedown.prevent` 而不是 `click` 触发：点按钮会让编辑器失去焦点，
  失焦后选区不再在表格里，工具条随即消失，点击落空。
-->
<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import type { TableAction } from '../composables/useTableToolbar';

defineProps<{ x: number; y: number }>();
const emit = defineEmits<{ action: [action: TableAction] }>();

const buttons: { action: TableAction; label: Parameters<typeof t>[0]; text: string }[] = [
  { action: 'addRowBefore', label: 'tableAddRowBefore', text: '↑+' },
  { action: 'addRowAfter', label: 'tableAddRowAfter', text: '↓+' },
  { action: 'addColumnBefore', label: 'tableAddColBefore', text: '←+' },
  { action: 'addColumnAfter', label: 'tableAddColAfter', text: '→+' },
  { action: 'deleteRow', label: 'tableDeleteRow', text: '行−' },
  { action: 'deleteColumn', label: 'tableDeleteCol', text: '列−' },
  { action: 'toggleHeaderRow', label: 'tableToggleHeader', text: 'H' },
];
</script>

<template>
  <div
    class="table-toolbar"
    :style="{ left: `${x}px`, top: `${y}px` }"
    role="toolbar"
    :aria-label="t('tableToolbarLabel')"
  >
    <button
      v-for="item in buttons"
      :key="item.action"
      type="button"
      :title="t(item.label)"
      :aria-label="t(item.label)"
      @mousedown.prevent
      @click="emit('action', item.action)"
    >
      {{ item.text }}
    </button>
    <span class="sep" />
    <button
      type="button"
      class="danger"
      :title="t('tableDelete')"
      :aria-label="t('tableDelete')"
      @mousedown.prevent
      @click="emit('action', 'deleteTable')"
    >
      ✕
    </button>
  </div>
</template>

<style scoped>
.table-toolbar {
  position: fixed;
  z-index: 120;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-overlay);
  box-shadow: var(--zz-shadow-md);
  user-select: none;
}

button {
  min-width: 28px;
  height: 24px;
  padding: 0 6px;
  border: none;
  border-radius: var(--zz-radius-sm);
  background: transparent;
  color: var(--zz-text-primary);
  font-family: inherit;
  font-size: var(--zz-font-sm);
  cursor: pointer;
}

button:hover {
  background: var(--zz-bg-hover);
}

button.danger:hover {
  background: var(--zz-danger);
  color: var(--zz-text-inverse);
}

.sep {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background: var(--zz-border-default);
}
</style>
