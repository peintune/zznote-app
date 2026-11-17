<!--
  导入报告（IMP-01）。

  单独成组件：报告页的表格与统计占 ~150 行模板，和向导的步骤流转无关。
  取消语义在 UI 上说明白：「已写入的文件保留」——用户看到 cancelled 会以为白做了。
-->
<script setup lang="ts">
import { computed } from 'vue';

import { t } from '../i18n/zh-CN';
import { formatSize } from '../lib/viewers';
import type { ReportView } from '../composables/useImportWizard';

const props = defineProps<{ report: ReportView }>();
const emit = defineEmits<{ export: []; close: [] }>();

const duration = computed(() =>
  Math.max(0, (props.report.finishedAt - props.report.startedAt) / 1000).toFixed(1),
);

/** 只显示失败与重命名的明细：成功项可能上千条，全列出来没人看。 */
const notable = computed(() =>
  props.report.results.filter((item) => item.status === 'failed' || item.status === 'renamed'),
);

const STATUS_LABEL: Record<string, string> = {
  ok: '成功',
  skipped: '跳过',
  renamed: '已重命名',
  overwritten: '已覆盖',
  failed: '失败',
};
</script>

<template>
  <div class="report">
    <p v-if="report.cancelled" class="banner warning">
      {{ t('importCancelled') }} — 已写入的文件保留在笔记库中。
    </p>

    <dl class="stats">
      <div>
        <dt>{{ t('importResultOk', { ok: report.stats.ok }) }}</dt>
        <dd>{{ formatSize(report.stats.bytes) }}</dd>
      </div>
      <div>
        <dt>{{ t('importResultSkipped', { skipped: report.stats.skipped }) }}</dt>
        <dd>{{ t('importConflicts', { count: report.stats.skipped }) }}</dd>
      </div>
      <div>
        <dt>{{ t('importResultFailed', { failed: report.stats.failed }) }}</dt>
        <dd>{{ t('importWarnings', { count: report.warnings.length }) }}</dd>
      </div>
      <div>
        <dt>耗时</dt>
        <dd>{{ duration }} 秒</dd>
      </div>
    </dl>

    <p class="target">→ {{ report.targetDir }}</p>

    <div v-if="notable.length > 0" class="list">
      <p class="list-title">需要留意（{{ notable.length }} 项）</p>
      <ul>
        <li v-for="(item, index) in notable.slice(0, 200)" :key="index">
          <span class="status" :class="item.status">{{ STATUS_LABEL[item.status] }}</span>
          <span class="source">{{ item.source }}</span>
          <span class="arrow">→</span>
          <span class="target-path">{{ item.targetPath }}</span>
          <span v-if="item.error" class="error">{{ item.error }}</span>
        </li>
      </ul>
      <p v-if="notable.length > 200" class="more">仅显示前 200 项，完整明细请导出报告。</p>
    </div>

    <div v-if="report.warnings.length > 0" class="warnings">
      <p class="list-title">警告（{{ report.warnings.length }} 条）</p>
      <ul>
        <li v-for="(warning, index) in report.warnings.slice(0, 100)" :key="index">
          {{ warning }}
        </li>
      </ul>
    </div>

    <footer>
      <button class="ghost" @click="emit('export')">
        {{ t('importExportReport') }}
      </button>
      <button class="primary" @click="emit('close')">
        {{ t('importClose') }}
      </button>
    </footer>
  </div>
</template>

<style scoped>
.report {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--zz-space-3);
  padding: var(--zz-space-4) var(--zz-space-5);
  overflow-y: auto;
}

.banner {
  margin: 0;
  padding: var(--zz-space-2) var(--zz-space-3);
  border-radius: var(--zz-radius-md);
  font-size: var(--zz-font-sm);
}

.banner.warning {
  background: rgba(255, 197, 61, 0.16);
  color: var(--zz-warning);
}

.stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--zz-space-2);
  margin: 0;
}

.stats > div {
  padding: var(--zz-space-3);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-canvas);
}

dt {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

dd {
  margin: 2px 0 0;
  font-size: var(--zz-font-lg);
  color: var(--zz-text-primary);
}

.target {
  margin: 0;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.list-title {
  margin: 0 0 var(--zz-space-1);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 2px 0;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-secondary);
  flex-wrap: wrap;
}

.status {
  flex: 0 0 auto;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--zz-bg-hover);
}

.status.failed {
  background: rgba(212, 56, 13, 0.12);
  color: var(--zz-danger);
}

.status.renamed {
  background: rgba(22, 119, 255, 0.12);
  color: var(--zz-brand);
}

.source,
.target-path {
  word-break: break-all;
}

.arrow {
  color: var(--zz-text-tertiary);
}

.error {
  color: var(--zz-danger);
}

.more {
  margin: var(--zz-space-1) 0 0;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.warnings ul li::before {
  content: '· ';
  color: var(--zz-text-tertiary);
}

footer {
  margin-top: auto;
  display: flex;
  justify-content: flex-end;
  gap: var(--zz-space-2);
  padding-top: var(--zz-space-3);
  border-top: 1px solid var(--zz-border-subtle);
}

.ghost,
.primary {
  height: 30px;
  padding: 0 var(--zz-space-4);
  border-radius: var(--zz-radius-md);
  font-size: var(--zz-font-md);
}

.ghost {
  border: 1px solid var(--zz-border-default);
  color: var(--zz-text-secondary);
}

.ghost:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.primary {
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
}

.primary:hover {
  background: var(--zz-brand-hover);
}
</style>
