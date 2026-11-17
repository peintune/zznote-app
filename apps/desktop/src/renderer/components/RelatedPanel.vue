<!--
  相关笔记面板（AI-07）。

  ## 为什么是「只读列表」而不是「插入链接按钮」

  这是用户明确要求的方向：**不要人做双向链接**。

  传统双链要求用户在写笔记时还想「这篇该链到谁」，链完不回头检查，
  图谱就慢慢变成假的。这里反过来：关系由索引算出来（标题词重叠、正文词重叠、
  共同标签、已有链接邻居，四信号加权），**一个字都不写进 Markdown**。

  好处不只是省事：
  - 改内容关系自动变，不会像手写链接那样过期；
  - 文件保持干净，换到 Obsidian / 其它编辑器没有任何痕迹；
  - 不需要「重命名后修链接」——本来就没有链接可修。

  ## 为什么不显示分数

  分数只有排序意义，用户看到「12 分」也不知道算高还是低。
  换成显示**命中信号**（「共同标签：项目甲」「标题相近」），
  用户能判断「这个推荐靠不靠谱」。信号由 `findRelated` 返回。
-->
<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { useVaultStore } from '../stores/vault';
import ZzIcon from './ZzIcon.vue';

/** 与 `findRelated` 返回的信号形状对齐。 */
interface Signal {
  type?: string;
  overlap?: number;
  tags?: string[];
  direction?: string;
}

interface RelatedItem {
  path: string;
  title: string;
  score: number;
  signals: Signal[];
}

const vault = useVaultStore();
const emit = defineEmits<{ open: [relPath: string] }>();

const items = ref<RelatedItem[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

/**
 * 防抖定时器。
 *
 * 切换笔记时 `activePath` 会变，但用户可能在文件树里连续点几下「预览」。
 * 每次都查索引是浪费（查询本身不贵，但界面会闪）。250ms 足够区分
 * 「快速浏览」与「停下来看这篇」。
 */
let timer: number | undefined;

async function load(relPath: string | null): Promise<void> {
  items.value = [];
  error.value = null;
  if (!relPath) return;
  // 只有 Markdown 有正文词与标签可算；其它类型（图片/PDF）没有相关笔记的意义。
  if (!/\.(md|markdown)$/i.test(relPath)) return;

  loading.value = true;
  try {
    // 标题从 frontmatter 取（`known.title` 优先，退回文件名）——标题词是
    // 四信号里权重最高的一个（3 分），给错了会让推荐质量明显下降。
    const file = await unwrap(window.zz.vault.readFile({ relPath }));
    const fallback = (relPath.split('/').pop() ?? relPath).replace(/\.(md|markdown)$/i, '');
    const title = file.frontmatter.known.title ?? fallback;

    const data = await unwrap(window.zz.index.related({ relPath, title, limit: 10 }));
    items.value = data.hits as RelatedItem[];
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    loading.value = false;
  }
}

watch(
  () => vault.activePath,
  (next) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(next), 250);
  },
  { immediate: true },
);

onBeforeUnmount(() => window.clearTimeout(timer));

/** 把信号翻成人话（界面只需要一句「为什么推荐」）。 */
function why(item: RelatedItem): string {
  const parts: string[] = [];
  for (const signal of item.signals) {
    if (signal.type === 'link')
      parts.push(signal.direction === 'out' ? '本笔记链接过' : '引用了本笔记');
    else if (signal.type === 'tag' && signal.tags?.length)
      parts.push(`共同标签 ${signal.tags.join('、')}`);
    else if (signal.type === 'title' && signal.overlap) parts.push('标题相近');
    else if (signal.type === 'term' && signal.overlap) parts.push(`${signal.overlap} 个关键词重合`);
  }
  return parts.join(' · ');
}
</script>

<template>
  <p v-if="error" class="empty">
    {{ error }}
  </p>
  <p v-else-if="loading" class="empty">
    {{ t('relatedLoading') }}
  </p>
  <p v-else-if="items.length === 0" class="empty">
    {{ t('relatedEmpty') }}
  </p>
  <template v-else>
    <p class="hint">
      {{ t('relatedHint') }}
    </p>
    <button
      v-for="item in items"
      :key="item.path"
      class="related-item"
      :title="item.path"
      @click="emit('open', item.path)"
    >
      <ZzIcon name="note" :size="13" class="icon" />
      <span class="text">
        <span class="name">{{ item.title }}</span>
        <span class="why">{{ why(item) }}</span>
      </span>
    </button>
  </template>
</template>

<style scoped>
.empty {
  margin: var(--zz-space-4) var(--zz-space-2);
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
  text-align: center;
  line-height: 1.7;
}

.hint {
  margin: 0 var(--zz-space-2) var(--zz-space-2);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  line-height: 1.6;
}

.related-item {
  display: flex;
  gap: var(--zz-space-2);
  width: 100%;
  padding: 5px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  text-align: left;
}

.related-item:hover {
  background: var(--zz-bg-hover);
}

.icon {
  flex: 0 0 auto;
  margin-top: 2px;
  color: var(--zz-text-tertiary);
}

.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.name {
  font-size: var(--zz-font-md);
  color: var(--zz-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.related-item:hover .name {
  color: var(--zz-text-primary);
}

/* 推荐理由用更小的字与更浅的色：它是辅助信息，不该和文件名抢注意力 */
.why {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
