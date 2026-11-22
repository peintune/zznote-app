<!--
  CSV/TSV 表格查看器（PV-01）。

  对接 `lib/csv.ts` 的解析；表格视图 + 源码视图双模式。
  超过 2000 行只渲染前 2000 行——十万行的表格会把界面卡死（虚拟滚动留给后续优化）。
-->
<script setup lang="ts">
import { computed, ref } from 'vue';

import { delimiterFor, parseCsv, takeRows } from '../../lib/csv';

const RENDER_LIMIT = 2000;

const props = defineProps<{ content: string; relPath: string }>();

const view = ref<'table' | 'source'>('table');

const table = computed(() => parseCsv(props.content, delimiterFor(props.relPath)));
const shown = computed(() => takeRows(table.value, RENDER_LIMIT));
</script>

<template>
  <div class="csv-viewer">
    <div class="toolbar">
      <button :class="{ active: view === 'table' }" @click="view = 'table'">表格</button>
      <button :class="{ active: view === 'source' }" @click="view = 'source'">源码</button>
      <span class="count"> {{ table.rows.length }} 行 · {{ table.columns }} 列 </span>
    </div>

    <textarea
      v-if="view === 'source'"
      class="source resize-none"
      spellcheck="false"
      readonly
      :value="content"
    />

    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th class="index" />
            <th v-for="(cell, index) in table.header" :key="index">
              {{ cell }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, rowIndex) in shown.rows" :key="rowIndex">
            <td class="index">
              {{ rowIndex + 1 }}
            </td>
            <td v-for="(cell, cellIndex) in row" :key="cellIndex">
              {{ cell }}
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="shown.truncated" class="notice">
        仅显示前 {{ RENDER_LIMIT }} 行（共 {{ table.rows.length }} 行），完整内容请切到「源码」。
      </p>
    </div>
  </div>
</template>

<style scoped>
.csv-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-surface);
}

.toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: var(--zz-space-1);
  padding: var(--zz-space-2) var(--zz-space-3);
  border-bottom: 1px solid var(--zz-border-subtle);
}

.toolbar button {
  padding: 2px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.toolbar button.active {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

.count {
  margin-left: auto;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.source {
  flex: 1;
  min-height: 0;
  padding: var(--zz-space-4) var(--zz-space-5);
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--zz-text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--zz-font-sm);
  line-height: 1.7;
}

.table-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

table {
  border-collapse: collapse;
  font-size: var(--zz-font-sm);
  min-width: 100%;
}

th,
td {
  padding: 4px var(--zz-space-2);
  border-bottom: 1px solid var(--zz-border-subtle);
  border-right: 1px solid var(--zz-border-subtle);
  text-align: left;
  white-space: pre;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
}

thead th {
  position: sticky;
  top: 0;
  background: var(--zz-bg-canvas);
  font-weight: 500;
  color: var(--zz-text-secondary);
  z-index: 1;
}

.index {
  position: sticky;
  left: 0;
  background: var(--zz-bg-canvas);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-xs);
  text-align: right;
  min-width: 40px;
}

tbody tr:hover td {
  background: var(--zz-bg-hover);
}

.notice {
  margin: 0;
  padding: var(--zz-space-3);
  text-align: center;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}
</style>
