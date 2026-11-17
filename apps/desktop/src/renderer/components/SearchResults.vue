<!--
  搜索结果列表（RET-01）。

  两种模式的渲染差异都在这里：文件名模式一行一条，全文模式带片段与高亮。
  拆出来是因为 QuickSearch 的输入/快捷键逻辑与「怎么画结果」是两件事。
-->
<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import type { FileItem, FullItem, SearchMode, Snippet } from '../composables/useQuickSearch';
import ZzIcon from './ZzIcon.vue';

defineProps<{
  mode: SearchMode;
  files: FileItem[];
  full: FullItem[];
  cursor: number;
  error: string | null;
}>();

const emit = defineEmits<{ pick: [index: number] }>();

/** 把片段按高亮区间拆成多段，供模板逐段渲染。 */
function splitSnippet(snippet: Snippet): { text: string; hit: boolean }[] {
  if (snippet.ranges.length === 0) return [{ text: snippet.text, hit: false }];

  const parts: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  for (const range of snippet.ranges) {
    if (range.start > cursor) {
      parts.push({ text: snippet.text.slice(cursor, range.start), hit: false });
    }
    parts.push({ text: snippet.text.slice(range.start, range.end), hit: true });
    cursor = range.end;
  }
  if (cursor < snippet.text.length) {
    parts.push({ text: snippet.text.slice(cursor), hit: false });
  }
  return parts;
}

/** 片段截断：只展示前 160 字，避免一条占满整屏。 */
function clip(text: string): string {
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}
</script>

<template>
  <div class="results">
    <p v-if="error" class="empty error">
      {{ error }}
    </p>

    <template v-else-if="mode === 'files'">
      <button
        v-for="(item, index) in files"
        :key="item.path"
        class="item"
        :class="{ active: index === cursor }"
        @click="emit('pick', index)"
      >
        <ZzIcon name="note" :size="13" class="item-icon" />
        <span class="item-title">{{ item.title || item.path }}</span>
        <span class="item-path">{{ item.path }}</span>
      </button>
      <p v-if="files.length === 0" class="empty">
        {{ t('searchNoMatch') }}
      </p>
    </template>

    <template v-else>
      <div
        v-for="(item, index) in full"
        :key="item.path"
        class="hit"
        :class="{ active: index === cursor }"
        @click="emit('pick', index)"
      >
        <div class="hit-head">
          <span class="item-title">{{ item.title || item.path }}</span>
          <span class="hit-count">{{ t('searchHitCount', { count: item.hits }) }}</span>
          <span class="item-path">{{ item.path }}</span>
        </div>
        <p v-for="(snippet, si) in item.snippets" :key="si" class="snippet">
          <span v-if="snippet.headingPath" class="snippet-heading">{{ snippet.headingPath }}</span>
          <span
            v-for="(part, pi) in splitSnippet({ ...snippet, text: clip(snippet.text) })"
            :key="pi"
            :class="{ mark: part.hit }"
            >{{ part.text }}</span
          >
        </p>
      </div>
      <p v-if="full.length === 0" class="empty">
        {{ t('searchNoMatch') }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.results {
  flex: 1;
  overflow-y: auto;
  padding: var(--zz-space-2);
}

.item,
.hit {
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
  width: 100%;
  padding: var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  text-align: left;
  cursor: pointer;
}

.hit {
  display: block;
}

.item.active,
.hit.active {
  background: var(--zz-bg-selected);
}

.item-icon {
  color: var(--zz-text-tertiary);
  flex: 0 0 auto;
}

.item-title {
  font-size: var(--zz-font-md);
  color: var(--zz-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-path {
  margin-left: auto;
  flex: 0 1 auto;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit-head {
  display: flex;
  align-items: baseline;
  gap: var(--zz-space-2);
}

.hit-count {
  font-size: var(--zz-font-xs);
  color: var(--zz-brand);
  flex: 0 0 auto;
}

.snippet {
  margin: 2px 0 0;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
  line-height: 1.7;
  word-break: break-word;
}

.snippet-heading {
  margin-right: var(--zz-space-1);
  color: var(--zz-text-tertiary);
}

.mark {
  padding: 0 1px;
  border-radius: 2px;
  background: rgba(255, 214, 102, 0.42);
  color: var(--zz-text-primary);
}

[data-theme='dark'] .mark {
  background: rgba(255, 197, 61, 0.28);
}

.empty {
  margin: var(--zz-space-5) 0;
  text-align: center;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-tertiary);
}

.empty.error {
  color: var(--zz-danger);
}
</style>
