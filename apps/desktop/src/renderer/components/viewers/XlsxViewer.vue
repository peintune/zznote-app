<!--
  Excel（xlsx）查看器（PV-03）。

  按手册 05：「SheetJS 解析 + 表格视图（多工作表）」。
  本卡用自研解析（`@zznote/preview` 的 `extractXlsx`）替代 SheetJS——
  正文与表格值只需读 `sharedStrings` + `sheetN.xml`，而 SheetJS 会带进完整公式引擎。
  代价：**不显示公式与样式**，只显示值。
-->
<script setup lang="ts">
import type { XlsxSheet } from '@zznote/preview';
import { computed, ref } from 'vue';

import { t } from '../../i18n/zh-CN';

const props = defineProps<{ sheets: XlsxSheet[] }>();

const active = ref(0);

const sheet = computed(() => props.sheets[active.value] ?? null);

/** 列数取最宽的一行：不同行的列数可能不一致。 */
const columns = computed(() =>
  sheet.value ? Math.max(0, ...sheet.value.rows.map((row) => row.length)) : 0,
);

/** 每 500 行一批渲染：十万行的表直接全渲染会卡死。 */
const RENDER_LIMIT = 500;
const visible = computed(() => sheet.value?.rows.slice(0, RENDER_LIMIT) ?? []);
const truncated = computed(() => (sheet.value?.rows.length ?? 0) > RENDER_LIMIT);
</script>

<template>
  <div class="xlsx-viewer">
    <div v-if="sheets.length > 1" class="tabs">
      <button
        v-for="(item, index) in sheets"
        :key="item.name"
        :class="{ active: index === active }"
        @click="active = index"
      >
        {{ item.name }}
      </button>
    </div>

    <div v-if="sheet" class="table-wrap">
      <table>
        <tbody>
          <tr v-for="(row, rowIndex) in visible" :key="rowIndex">
            <td class="index">
              {{ rowIndex + 1 }}
            </td>
            <td v-for="column in columns" :key="column">
              {{ row[column - 1] ?? '' }}
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="truncated" class="notice">
        {{ t('xlsxTruncated', { limit: RENDER_LIMIT }) }}
      </p>
      <p v-if="visible.length === 0" class="notice">
        {{ t('xlsxEmpty') }}
      </p>
    </div>

    <p v-else class="notice">
      {{ t('xlsxEmpty') }}
    </p>
  </div>
</template>

<style scoped>
.xlsx-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-surface);
}

.tabs {
  flex: 0 0 auto;
  display: flex;
  gap: 2px;
  padding: var(--zz-space-2) var(--zz-space-3) 0;
  overflow-x: auto;
  border-bottom: 1px solid var(--zz-border-subtle);
}

.tabs button {
  flex: 0 0 auto;
  padding: 4px var(--zz-space-3);
  border-radius: var(--zz-radius-sm) var(--zz-radius-sm) 0 0;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  border: 1px solid transparent;
  border-bottom: none;
}

.tabs button:hover {
  background: var(--zz-bg-hover);
}

.tabs button.active {
  background: var(--zz-bg-surface);
  border-color: var(--zz-border-subtle);
  color: var(--zz-text-primary);
  /* 盖住下边框，让 active 页签与表格连成一体 */
  margin-bottom: -1px;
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

td {
  padding: 3px var(--zz-space-2);
  border-bottom: 1px solid var(--zz-border-subtle);
  border-right: 1px solid var(--zz-border-subtle);
  white-space: pre;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
}

td.index {
  position: sticky;
  left: 0;
  background: var(--zz-bg-canvas);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-xs);
  text-align: right;
  min-width: 40px;
}

tbody tr:hover td:not(.index) {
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
