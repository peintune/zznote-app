<!--
  标签面板（ED-05）。

  全库标签按使用次数排序；点标签展开该标签下的笔记。
  数据全部来自索引（`tags` 表），**不扫文件**——标签是索引的一部分，
  这样 1 万篇笔记的标签面板也是瞬开。
-->
<script setup lang="ts">
import { ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';

const emit = defineEmits<{ open: [relPath: string] }>();

interface TagItem {
  tag: string;
  count: number;
}

const tags = ref<TagItem[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
/** 展开中的标签，`null` 表示全部收起。 */
const expanded = ref<string | null>(null);
const files = ref<{ path: string; title: string }[]>([]);

async function loadTags(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const data = await unwrap(window.zz.index.allTags({ limit: 500 }));
    tags.value = data.tags;
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    loading.value = false;
  }
}

async function toggle(tag: string): Promise<void> {
  if (expanded.value === tag) {
    expanded.value = null;
    files.value = [];
    return;
  }
  expanded.value = tag;
  files.value = [];
  try {
    const data = await unwrap(window.zz.index.filesByTag({ tag, limit: 200 }));
    files.value = data.files;
  } catch (caught) {
    error.value = errorText(caught);
  }
}

watch(expanded, (value) => {
  if (value === null) files.value = [];
});

void loadTags();

defineExpose({ reload: loadTags });
</script>

<template>
  <div class="tags">
    <p v-if="error" class="empty">
      {{ error }}
    </p>
    <p v-else-if="loading" class="empty">
      {{ t('panelTagsLoading') }}
    </p>
    <p v-else-if="tags.length === 0" class="empty">
      {{ t('panelTagsEmpty') }}
    </p>

    <template v-else>
      <div v-for="item in tags" :key="item.tag" class="tag-block">
        <button class="tag" :class="{ active: expanded === item.tag }" @click="toggle(item.tag)">
          <span class="hash">#</span>
          <span class="label">{{ item.tag }}</span>
          <span class="count">{{ item.count }}</span>
        </button>

        <template v-if="expanded === item.tag">
          <button
            v-for="file in files"
            :key="file.path"
            class="file"
            :title="file.path"
            @click="emit('open', file.path)"
          >
            {{ file.title || file.path }}
          </button>
          <p v-if="files.length === 0" class="empty small">
            {{ t('panelTagsEmpty') }}
          </p>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tags {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tag-block {
  display: flex;
  flex-direction: column;
}

.tag {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  text-align: left;
  font-size: var(--zz-font-md);
  color: var(--zz-text-secondary);
}

.tag:hover,
.tag.active {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.hash {
  color: var(--zz-text-tertiary);
}

.label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.count {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.file {
  padding: 4px var(--zz-space-2) 4px calc(var(--zz-space-2) + 14px);
  border-radius: var(--zz-radius-sm);
  text-align: left;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.empty {
  margin: var(--zz-space-4) var(--zz-space-2);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
  text-align: center;
}

.empty.small {
  margin: var(--zz-space-2);
}

.panel-tags .empty {
  margin: var(--zz-space-3) var(--zz-space-2);
}
</style>
