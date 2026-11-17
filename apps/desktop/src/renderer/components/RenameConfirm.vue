<!--
  重命名引用变更清单（CORE-02）。

  重命名会影响其它笔记时弹出，列出「哪个文件的第几行从什么改成什么」。
  这是手册 12 验收里的「修改前显示变更清单；可以撤销」——
  本组件负责「显示 + 确认」，撤销由「取消」实现（确认前不落盘任何东西）。
-->
<script setup lang="ts">
import { computed } from 'vue';

import { t } from '../i18n/zh-CN';

const props = defineProps<{
  from: string;
  to: string;
  edits: {
    path: string;
    count: number;
    changes: { from: string; to: string; line: number }[];
  }[];
}>();

const emit = defineEmits<{ confirm: []; cancel: [] }>();

/** 总改动处数，「共 N 处」用。 */
const total = computed(() => props.edits.reduce((sum, edit) => sum + edit.count, 0));
</script>

<template>
  <div class="backdrop" @mousedown.self="emit('cancel')">
    <div class="dialog">
      <header>
        <h2>{{ t('renameRefsTitle') }}</h2>
        <p class="subtitle">
          {{ t('renameRefsSummary', { from: from, to: to, files: edits.length, count: total }) }}
        </p>
      </header>

      <div class="list">
        <section v-for="edit in edits" :key="edit.path">
          <p class="file">
            <span class="file-path">{{ edit.path }}</span>
            <span class="file-count">{{ t('renameRefsFileCount', { count: edit.count }) }}</span>
          </p>
          <ul>
            <li v-for="(change, index) in edit.changes" :key="index">
              <span class="line">{{ t('renameRefsLine', { line: change.line }) }}</span>
              <code class="before">{{ change.from }}</code>
              <span class="arrow">→</span>
              <code class="after">{{ change.to }}</code>
            </li>
          </ul>
        </section>
      </div>

      <footer>
        <button class="ghost" @click="emit('cancel')">
          {{ t('commonCancel') }}
        </button>
        <button class="primary" @click="emit('confirm')">
          {{ t('renameRefsConfirm') }}
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 250;
  display: grid;
  place-items: center;
  padding: 6vh 4vw;
  background: rgba(0, 0, 0, 0.32);
}

.dialog {
  width: min(680px, 92vw);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  border-radius: var(--zz-radius-lg);
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  box-shadow: var(--zz-shadow-lg);
  overflow: hidden;
}

header {
  padding: var(--zz-space-4) var(--zz-space-5) var(--zz-space-3);
  border-bottom: 1px solid var(--zz-border-subtle);
}

h2 {
  margin: 0 0 var(--zz-space-1);
  font-size: var(--zz-font-lg);
  font-weight: 600;
}

.subtitle {
  margin: 0;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
  line-height: 1.7;
}

.list {
  flex: 1;
  overflow-y: auto;
  padding: var(--zz-space-3) var(--zz-space-5);
}

section + section {
  margin-top: var(--zz-space-4);
}

.file {
  display: flex;
  align-items: baseline;
  gap: var(--zz-space-2);
  margin: 0 0 var(--zz-space-1);
}

.file-path {
  font-size: var(--zz-font-md);
  color: var(--zz-text-primary);
  font-weight: 500;
}

.file-count {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

ul {
  margin: 0;
  padding-left: var(--zz-space-4);
  list-style: none;
}

li {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 2px 0;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
  flex-wrap: wrap;
}

.line {
  flex: 0 0 auto;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  min-width: 44px;
}

code {
  padding: 1px 4px;
  border-radius: var(--zz-radius-sm);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--zz-font-xs);
  word-break: break-all;
}

code.before {
  background: rgba(212, 56, 13, 0.1);
  color: var(--zz-danger);
}

code.after {
  background: rgba(56, 158, 13, 0.12);
  color: var(--zz-success);
}

.arrow {
  color: var(--zz-text-tertiary);
}

footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--zz-space-2);
  padding: var(--zz-space-3) var(--zz-space-5);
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
