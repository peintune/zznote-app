<!--
  纯文本 / 代码查看器（PV-01，UI-04 加语法高亮）。

  高亮的实现方式：**镜像层**。
  - 底层：`<pre><code>` 渲染带颜色的 HTML（由 lowlight 生成）；
  - 顶层：一个**全透明文字**的 `<textarea>`，负责输入与光标。

  为什么不用 CodeMirror：它更能干（折叠、多光标、行号槽），但主包要多 300KB+，
  而这里的诉求只是「看代码有颜色」。镜像层约 60 行搞定，代价是必须保证
  两层的字体/行高/换行/内边距**完全一致**，否则光标会错位——所以这些值统一
  定义在 `.mirror, .source` 同一条规则里。

  只读时（`editable: false`）不渲染 textarea，直接显示高亮结果，省一层开销。
-->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';

import { detectLanguage, lowlight } from '../../lib/highlight';
// 语法高亮配色（hljs 类名 → token 变量），与编辑器共用一套。
import '../../styles/code-highlight.css';

const props = defineProps<{
  content: string;
  editable: boolean;
  /** 文件路径，用来猜语言（高亮与语言标注都靠它）。 */
  relPath?: string;
}>();

const emit = defineEmits<{ 'update:content': [value: string] }>();

const area = ref<HTMLTextAreaElement | null>(null);
const mirror = ref<HTMLElement | null>(null);

const lines = computed(() => props.content.split('\n').length);
const chars = computed(() => props.content.length);

/**
 * 语言：扩展名优先，没有扩展名才看 shebang（UI-05）。
 * 无扩展名的脚本（`bin/deploy`）靠 `#!/usr/bin/env python3` 才能高亮。
 */
const language = computed(() => detectLanguage(props.relPath ?? '', props.content));

/**
 * 高亮后的 HTML。
 *
 * lowlight 产出 hast（抽象语法树），这里手动转成 HTML：节点只有 `span` +
 * `className`，为它引入 `hast-util-to-html` 不值当。
 * 所有文本都过 `escapeHtml`，不存在注入（内容来自本地文件，也要照样转义）。
 */
const highlighted = computed(() => {
  const lang = language.value;
  if (!lang) return escapeHtml(props.content);
  try {
    return hastToHtml(lowlight.highlight(lang, props.content) as HastNode);
  } catch {
    // 语法表异常时退回纯文本，不要让整个查看器崩掉。
    return escapeHtml(props.content);
  }
});

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface HastNode {
  type: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
}

function hastToHtml(node: HastNode): string {
  if (node.type === 'text') return escapeHtml(node.value ?? '');
  const inner = (node.children ?? []).map(hastToHtml).join('');
  if (node.type !== 'element') return inner;
  const classes = Array.isArray(node.properties?.className)
    ? (node.properties.className as string[]).join(' ')
    : '';
  return classes ? `<span class="${classes}">${inner}</span>` : inner;
}

function onInput(event: Event): void {
  emit('update:content', (event.target as HTMLTextAreaElement).value);
}

/** 滚动同步：两层必须一起滚，否则看到的高亮和光标不在同一处。 */
function onScroll(event: Event): void {
  const source = event.target as HTMLTextAreaElement;
  const layer = mirror.value;
  if (!layer) return;
  layer.scrollTop = source.scrollTop;
  layer.scrollLeft = source.scrollLeft;
}

// 切换文件后把滚动位置归零，否则会继承上一个文件的偏移。
watch(
  () => props.relPath,
  () => {
    void nextTick(() => {
      if (area.value) area.value.scrollTop = 0;
      if (mirror.value) mirror.value.scrollTop = 0;
    });
  },
);
</script>

<template>
  <div class="text-viewer">
    <div class="pane">
      <!-- 高亮层：只负责显示 -->
      <pre ref="mirror" class="mirror" aria-hidden="true"><code v-html="highlighted" /></pre>

      <!-- 输入层：文字全透明，只留光标与选区 -->
      <textarea
        v-if="editable"
        ref="area"
        class="source resize-none"
        spellcheck="false"
        :value="content"
        @input="onInput"
        @scroll="onScroll"
      />
    </div>

    <p class="meta">
      <span v-if="language" class="lang">{{ language }}</span>
      {{ lines }} 行 · {{ chars }} 字符
    </p>
  </div>
</template>

<style scoped>
.text-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-surface);
}

.pane {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
}

/*
  镜像层与输入层必须共享这些排版值，否则光标位置会和高亮文字错开。
  改这里时两个元素同时生效——这是镜像层方案唯一的维护成本（也是必须写成
  同一个选择器列表的原因）。
*/
.mirror,
.source {
  position: absolute;
  inset: 0;
  margin: 0;
  padding: var(--zz-space-5) var(--zz-space-6);
  border: none;
  font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
  font-size: var(--zz-font-md);
  line-height: 1.75;
  tab-size: 2;
  white-space: pre;
  overflow: auto;
  word-wrap: normal;
}

.mirror {
  background: transparent;
  color: var(--zz-text-primary);
  pointer-events: none;
}

.source {
  background: transparent;
  outline: none;
  resize: none;
  /* 透明文字 + 可见光标：文字由下层负责显示 */
  color: transparent;
  caret-color: var(--zz-text-primary);
}

/* 选区要有底色，但文字仍透明——否则选中时会出现重影 */
.source::selection {
  background: var(--zz-bg-text-selection);
}

.meta {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
  margin: 0;
  /* 与侧栏底栏、编辑器状态栏同高，上边框才能连成一条线 */
  height: var(--zz-statusbar-height);
  padding: 0 var(--zz-space-4);
  border-top: 1px solid var(--zz-border-subtle);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.lang {
  padding: 0 5px;
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-hover);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
</style>
