<!--
  文件过滤面板（UI-02）：输入关键词后展示扁平命中列表。

  为什么扁平而不是在树上高亮：笔记库动辄上千文件，树上高亮要遍历全部已加载目录，
  而用户真实的意图是「找一篇文件」——扁平结果更快也更符合预期。
  上限 50 条，超出让用户收窄关键词。
-->
<script setup lang="ts">
import { computed } from 'vue';

import { t } from '../i18n/zh-CN';
import { useTreeStore } from '../stores/tree';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{ keyword: string }>();
const emit = defineEmits<{ 'update:keyword': [value: string]; open: [path: string]; clear: [] }>();

const tree = useTreeStore();

const value = computed({
  get: () => props.keyword,
  set: (next: string) => emit('update:keyword', next),
});
</script>

<template>
  <div class="filter">
    <ZzIcon name="search" :size="13" class="filter-icon" />
    <input v-model="value" class="filter-input" :placeholder="t('search')" />
    <button v-if="keyword" class="filter-clear" @click="emit('clear')">
      <ZzIcon name="close" :size="12" />
    </button>
  </div>

  <template v-if="keyword.trim()">
    <button
      v-for="entry in tree.filteredFiles"
      :key="entry.path"
      class="filter-item"
      @click="emit('open', entry.path)"
    >
      <ZzIcon name="note" :size="13" />
      <span class="filter-name">{{ entry.name }}</span>
      <span class="filter-path">{{ entry.path }}</span>
    </button>
    <p v-if="tree.filteredFiles.length === 0" class="empty">
      {{ t('welcomeRecentEmpty') }}
    </p>
  </template>
</template>

<style scoped>
.filter {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0 var(--zz-space-2) var(--zz-space-1);
  padding: 0 var(--zz-space-1);
  height: 26px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-canvas);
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

.filter-name {
  flex: 0 0 auto;
  font-size: var(--zz-font-md);
}

.filter-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  text-align: right;
}

.empty {
  margin: var(--zz-space-4) var(--zz-space-2);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
  text-align: center;
  line-height: 1.7;
}
</style>
