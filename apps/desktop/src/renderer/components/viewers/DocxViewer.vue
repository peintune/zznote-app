<!--
  Word（docx）查看器（PV-03）。

  不是「高保真还原 Word 排版」——那需要完整的 OOXML 样式引擎（mammoth/docx-preview 也只做到近似）。
  本卡的目标是**读得懂**：标题层级、段落、列表、表格文字都在，样式统一按笔记的字排版。
  这对「在笔记库里翻一份合同」够用；要精确排版就用系统应用打开（兜底卡提供入口）。
-->
<script setup lang="ts">
import type { DocxDocument } from '@zznote/preview';
import { computed } from 'vue';

const props = defineProps<{ document: DocxDocument }>();

/** 段落与标题分开渲染，便于统一间距。 */
const blocks = computed(() => props.document.paragraphs);
</script>

<template>
  <div class="docx-viewer">
    <article class="page">
      <template v-for="(paragraph, index) in blocks" :key="index">
        <h1 v-if="paragraph.heading === 1" class="heading h1">
          {{ paragraph.text }}
        </h1>
        <h2 v-else-if="paragraph.heading === 2" class="heading h2">
          {{ paragraph.text }}
        </h2>
        <h3 v-else-if="paragraph.heading === 3" class="heading h3">
          {{ paragraph.text }}
        </h3>
        <h4 v-else-if="paragraph.heading >= 4" class="heading h4">
          {{ paragraph.text }}
        </h4>
        <li v-else-if="paragraph.list" class="list-item">
          {{ paragraph.text }}
        </li>
        <p v-else class="paragraph">
          {{ paragraph.text }}
        </p>
      </template>
    </article>
  </div>
</template>

<style scoped>
.docx-viewer {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--zz-bg-canvas);
  padding: var(--zz-space-6) var(--zz-space-4);
}

/* 模拟纸张：白底 + 阴影 + 合适行宽，读长文档比铺满屏幕舒服 */
.page {
  max-width: 720px;
  margin: 0 auto;
  padding: 56px 64px 72px;
  background: #fff;
  border-radius: var(--zz-radius-sm);
  box-shadow: var(--zz-shadow-md);
  color: #1f2328;
  font-size: 15px;
  line-height: 1.85;
}

[data-theme='dark'] .page {
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  box-shadow: none;
  border: 1px solid var(--zz-border-subtle);
}

.heading {
  margin: 1.4em 0 0.5em;
  font-weight: 600;
  line-height: 1.4;
}

.h1 {
  margin-top: 0;
  font-size: 1.7em;
}

.h2 {
  font-size: 1.35em;
}

.h3 {
  font-size: 1.15em;
}

.h4 {
  font-size: 1em;
}

.paragraph {
  margin: 0.7em 0;
  white-space: pre-wrap;
  word-break: break-word;
}

.list-item {
  margin: 0.3em 0 0.3em 1.4em;
  white-space: pre-wrap;
  word-break: break-word;
  list-style: disc;
}
</style>
