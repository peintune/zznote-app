<!--
  反链面板（ED-05）。

  两块（手册 04）：
  - 已链接：索引 `links` 表里指向本笔记的笔记；
  - 提到了但没链接：正文里出现了本笔记标题/别名、但没写成 `[[...]]` 的位置。

  短语（标题 + 别名）由本组件算好再传给索引：索引侧只认「一段文本」，
  不知道「标题」这个语义。这样反链的匹配规则（归一化、代码屏蔽）全部留在
  `packages/index` 的纯函数里，可单测。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { useVaultStore } from '../stores/vault';

interface LinkedItem {
  path: string;
  title: string;
  kind: string;
}

interface MentionItem {
  path: string;
  phrase: string;
  line: number;
  text: string;
  kind: 'link' | 'text';
}

const vault = useVaultStore();
const emit = defineEmits<{ open: [relPath: string, line?: number] }>();

const linked = ref<LinkedItem[]>([]);
const mentioned = ref<MentionItem[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

/** 从 frontmatter 取标题与别名，加上文件名本身。 */
async function phrasesOf(relPath: string): Promise<string[]> {
  const data = await unwrap(window.zz.vault.readFile({ relPath }));
  const known = data.frontmatter.known;
  const fileName = (relPath.split('/').pop() ?? relPath).replace(/\.(md|markdown)$/i, '');

  const phrases = [fileName];
  if (known.title) phrases.push(known.title);
  for (const alias of known.aliases ?? []) phrases.push(alias);
  // 去重并丢掉空串——空短语会让 `chunksContaining` 变成全表扫。
  return [...new Set(phrases.map((item) => item.trim()).filter((item) => item.length > 0))];
}

async function load(relPath: string | null): Promise<void> {
  linked.value = [];
  mentioned.value = [];
  error.value = null;
  if (!relPath) return;

  loading.value = true;
  try {
    const phrases = await phrasesOf(relPath);
    const data = await unwrap(window.zz.index.backlinks({ relPath, phrases, limit: 200 }));
    linked.value = data.linked;
    mentioned.value = data.mentioned;
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    loading.value = false;
  }
}

watch(() => vault.activePath, load, { immediate: true });

/** 提到但没链接的那些（面板里单独一组）。 */
const textMentions = computed(() => mentioned.value.filter((item) => item.kind === 'text'));

defineExpose({ reload: () => void load(vault.activePath) });
</script>

<template>
  <div class="backlinks">
    <p v-if="error" class="empty">
      {{ error }}
    </p>
    <p v-else-if="loading" class="empty">
      {{ t('vaultLoading') }}
    </p>

    <template v-else>
      <section v-if="linked.length > 0">
        <h3>{{ t('panelBacklinksLinked') }} · {{ linked.length }}</h3>
        <button
          v-for="item in linked"
          :key="item.path"
          class="row"
          :title="item.path"
          @click="emit('open', item.path)"
        >
          <span class="name">{{ item.title || item.path }}</span>
          <span class="detail">{{ item.path }}</span>
        </button>
      </section>

      <section v-if="textMentions.length > 0">
        <h3>{{ t('panelBacklinksMentioned') }} · {{ textMentions.length }}</h3>
        <button
          v-for="item in textMentions"
          :key="`${item.path}-${item.line}-${item.phrase}`"
          class="row mention"
          :title="item.path"
          @click="emit('open', item.path, item.line)"
        >
          <span class="name">{{ item.text }}</span>
          <span class="detail">{{ item.path }}:{{ item.line }}</span>
        </button>
      </section>

      <p v-if="linked.length === 0 && textMentions.length === 0" class="empty">
        {{ t('panelBacklinksEmpty') }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.backlinks {
  display: flex;
  flex-direction: column;
  gap: var(--zz-space-3);
}

h3 {
  margin: 0 0 var(--zz-space-1);
  padding: 0 var(--zz-space-2);
  font-size: var(--zz-font-sm);
  font-weight: 500;
  color: var(--zz-text-tertiary);
}

.row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 5px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  text-align: left;
}

.row:hover {
  background: var(--zz-bg-hover);
}

.name {
  font-size: var(--zz-font-md);
  color: var(--zz-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mention .name {
  white-space: normal;
  color: var(--zz-text-secondary);
}

.detail {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty {
  margin: var(--zz-space-4) var(--zz-space-2);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
  text-align: center;
}
</style>
