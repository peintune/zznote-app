<!--
  右侧面板（UI-01 / ED-05）：大纲 / 反链 / 标签 / 属性。
  大纲从 Markdown 的 ATX 与 setext 标题里提取；属性读 frontmatter 并可表单编辑；
  反链与标签走索引（`index.backlinks` / `index.allTags`）。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { useUiStore } from '../stores/ui';
import { useVaultStore } from '../stores/vault';
import BacklinksPanel from './BacklinksPanel.vue';
import PropsEditor from './PropsEditor.vue';
import RelatedPanel from './RelatedPanel.vue';
import TagsPanel from './TagsPanel.vue';
import ZzIcon from './ZzIcon.vue';

interface OutlineItem {
  level: number;
  text: string;
  line: number;
}

/**
 * 页签。「相关」放第一位（AI-07）：
 * 用户明确不要手写双向链接，关系由索引算出，所以它是最常用的入口。
 */
type PanelTab = 'related' | 'outline' | 'backlinks' | 'tags' | 'props';

const vault = useVaultStore();
const ui = useUiStore();

const emit = defineEmits<{ goto: [line: number]; open: [relPath: string, line?: number] }>();

const tab = ref<PanelTab>('related');
const content = ref('');
const frontmatterData = ref<Record<string, unknown>>({});
const loading = ref(false);
const error = ref<string | null>(null);
/** 是否处于属性编辑状态。 */
const editing = ref(false);

/**
 * 提取标题。
 *
 * 只识别 ATX（`#`）与 setext（下一行 `===`/`---`）两种，代码块内的 `#` 不算标题——
 * 否则代码样例会把大纲污染。围栏用 ``` / ~~~ 两种，且允许缩进。
 */
function extractOutline(markdown: string): OutlineItem[] {
  const lines = markdown.split(/\r?\n/);
  const items: OutlineItem[] = [];
  let fence: string | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (fence === null) fence = marker[0]!;
      else if (marker[0] === fence) fence = null;
      continue;
    }
    if (fence) continue;

    const atx = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (atx) {
      items.push({ level: atx[1]!.length, text: atx[2] || '(空标题)', line: index + 1 });
      continue;
    }

    const next = lines[index + 1] ?? '';
    if (line.trim() && /^\s{0,3}(=+|-{2,})\s*$/.test(next)) {
      const level = next.trim().startsWith('=') ? 1 : 2;
      items.push({ level, text: line.trim(), line: index + 1 });
      index += 1;
    }
  }

  return items;
}

const outline = computed(() => extractOutline(content.value));
const propEntries = computed(() =>
  Object.entries(frontmatterData.value).filter(([key]) => key !== 'position'),
);

async function loadNote(relPath: string | null): Promise<void> {
  content.value = '';
  frontmatterData.value = {};
  error.value = null;
  editing.value = false;
  if (!relPath) return;

  loading.value = true;
  try {
    const data = await unwrap(window.zz.vault.readFile({ relPath }));
    content.value = data.content;
    frontmatterData.value = data.frontmatter.data;
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    loading.value = false;
  }
}

watch(() => vault.activePath, loadNote, { immediate: true });

const TABS = computed<{ key: PanelTab; label: string }[]>(() => [
  { key: 'related', label: t('panelRelated') },
  { key: 'outline', label: t('panelOutline') },
  { key: 'backlinks', label: t('panelBacklinks') },
  { key: 'tags', label: t('panelTags') },
  { key: 'props', label: t('panelProps') },
]);
</script>

<template>
  <aside class="panel" :aria-label="t('workspaceNoteDetails')">
    <header class="panel-heading">
      <h2>{{ t('workspaceNoteDetails') }}</h2>
      <button class="panel-close" :title="t('commonClose')" @click="ui.togglePanel()">
        <ZzIcon name="close" :size="16" />
      </button>
    </header>
    <div class="tabs" role="group" :aria-label="t('workspaceNoteDetails')">
      <button
        v-for="item in TABS"
        :key="item.key"
        class="tab"
        :class="{ active: tab === item.key }"
        :aria-pressed="tab === item.key"
        @click="tab = item.key"
      >
        {{ item.label }}
      </button>
    </div>

    <div class="body">
      <p v-if="error" class="empty">
        {{ error }}
      </p>

      <RelatedPanel v-else-if="tab === 'related'" @open="(relPath) => emit('open', relPath)" />

      <template v-else-if="tab === 'outline'">
        <p v-if="loading" class="empty">
          {{ t('vaultLoading') }}
        </p>
        <template v-else>
          <button
            v-for="item in outline"
            :key="`${item.line}-${item.text}`"
            class="outline-item"
            :style="{ paddingLeft: `${(item.level - 1) * 12 + 8}px` }"
            :title="`第 ${item.line} 行`"
            @click="emit('goto', item.line)"
          >
            {{ item.text }}
          </button>
          <p v-if="outline.length === 0" class="empty">
            {{ t('panelOutlineEmpty') }}
          </p>
        </template>
      </template>

      <BacklinksPanel
        v-else-if="tab === 'backlinks'"
        @open="(relPath, line) => emit('open', relPath, line)"
      />

      <TagsPanel v-else-if="tab === 'tags'" @open="(relPath) => emit('open', relPath)" />

      <PropsEditor
        v-else-if="editing && vault.activePath"
        :rel-path="vault.activePath"
        :data="frontmatterData"
        @saved="loadNote(vault.activePath)"
        @cancel="editing = false"
      />

      <template v-else>
        <dl v-if="propEntries.length > 0" class="props">
          <template v-for="[key, value] in propEntries" :key="key">
            <dt>{{ key }}</dt>
            <dd>{{ Array.isArray(value) ? value.join(', ') : String(value ?? '') }}</dd>
          </template>
        </dl>
        <p v-else class="empty">
          {{ t('panelPropsEmpty') }}
        </p>
        <button v-if="vault.activePath" class="action" @click="editing = true">
          {{ propEntries.length > 0 ? t('panelPropsEdit') : t('panelPropsAdd') }}
        </button>
      </template>
    </div>
  </aside>
</template>

<style scoped src="../styles/panel.css"></style>
