<!--
  文件过滤面板（UI-02）：输入关键词后展示扁平命中列表。

  为什么扁平而不是在树上高亮：笔记库动辄上千文件，树上高亮要遍历全部已加载目录，
  而用户真实的意图是「找一篇文件」——扁平结果更快也更符合预期。
  上限 50 条，超出让用户收窄关键词。
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { fileVisual } from '../lib/file-types';
import { useTreeStore } from '../stores/tree';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{ keyword: string }>();
const emit = defineEmits<{
  'update:keyword': [value: string];
  open: [path: string];
  clear: [];
  close: [];
}>();

const tree = useTreeStore();
const input = ref<HTMLInputElement | null>(null);
const results = computed(() =>
  tree.filteredFiles.map((entry) => ({ ...entry, visual: fileVisual(entry.name) })),
);

onMounted(() => input.value?.focus());

const value = computed({
  get: () => props.keyword,
  set: (next: string) => emit('update:keyword', next),
});
</script>

<template>
  <div class="filter" @keydown.esc.stop="emit('close')">
    <ZzIcon name="search" :size="13" class="filter-icon" />
    <input
      ref="input"
      v-model="value"
      class="filter-input"
      :aria-label="t('workspaceFilter')"
      :placeholder="t('workspaceFilter')"
    />
    <button v-if="keyword" class="filter-clear" :title="t('workspaceClearFilter')" @click="emit('clear'); input?.focus()">
      <ZzIcon name="close" :size="12" />
    </button>
  </div>

  <template v-if="keyword.trim()">
    <button
      v-for="entry in results"
      :key="entry.path"
      class="filter-item"
      :title="entry.path"
      @click="emit('open', entry.path)"
    >
      <ZzIcon :name="entry.visual.icon" :style="{ color: `var(${entry.visual.colorVar})` }" />
      <span class="filter-text">
        <span class="filter-name">{{ entry.name }}</span>
        <span v-if="entry.path !== entry.name" class="filter-path">{{ entry.path }}</span>
      </span>
    </button>
    <p v-if="tree.filteredFiles.length === 0" class="empty">
      {{ t('workspaceNoMatches') }}
    </p>
  </template>
</template>

<style scoped>
.filter {
  display: flex;
  align-items: center;
  gap: 4px;
  position: sticky;
  z-index: 1;
  top: 0;
  margin: 1px var(--zz-space-1) var(--zz-space-2);
  padding: 0 var(--zz-space-2);
  height: 32px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-surface);
}

.filter:focus-within {
  border-color: var(--zz-brand);
}

.filter-icon {
  color: var(--zz-text-tertiary);
}

.filter-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--zz-text-primary);
  font-family: inherit;
  font-size: var(--zz-font-sm);
  outline: none;
}

.filter-clear {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-tertiary);
}

.filter-clear:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.filter-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-secondary);
  text-align: left;
}

.filter-item:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.filter-text {
  display: grid;
  min-width: 0;
}

.filter-name,
.filter-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.filter-path {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.empty {
  margin: var(--zz-space-4) var(--zz-space-2);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
  text-align: center;
  line-height: 1.7;
}
</style>
