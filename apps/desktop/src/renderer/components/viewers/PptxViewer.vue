<!--
  PPT（pptx）查看器（PV-03）。

  手册 05 说「@vue-office/pptx；效果不好时提示用系统应用打开」。
  本卡选择**第二种**：按幻灯片列出文本。

  理由：pptx 的视觉全靠形状、主题、动画，抽出来重绘必然「像但不是」，
  反而比「清楚地列出每页有什么文字」更糟。看版式请用系统应用打开（兜底卡有入口）。
  这对「翻一下这份 deck 讲了什么」够用。
-->
<script setup lang="ts">
import { computed } from 'vue';

import { t } from '../../i18n/zh-CN';

const props = defineProps<{ slides: string[][] }>();

const count = computed(() => props.slides.length);
</script>

<template>
  <div class="pptx-viewer">
    <p class="hint">
      {{ t('pptxHint', { count }) }}
    </p>

    <div class="slides">
      <section v-for="(parts, index) in slides" :key="index" class="slide">
        <p class="slide-no">
          {{ index + 1 }}
        </p>
        <div class="slide-body">
          <p v-if="parts.length === 0" class="empty">
            {{ t('pptxSlideEmpty') }}
          </p>
          <p
            v-for="(line, lineIndex) in parts"
            :key="lineIndex"
            :class="lineIndex === 0 ? 'title' : 'text'"
          >
            {{ line }}
          </p>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.pptx-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-canvas);
}

.hint {
  flex: 0 0 auto;
  margin: 0;
  padding: 6px var(--zz-space-4);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  border-bottom: 1px solid var(--zz-border-subtle);
  background: var(--zz-bg-surface);
}

.slides {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--zz-space-3);
  padding: var(--zz-space-4);
}

.slide {
  display: flex;
  gap: var(--zz-space-3);
  padding: var(--zz-space-4);
  /* 16:9 的观感，但高度自适应内容 */
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-surface);
  border: 1px solid var(--zz-border-subtle);
}

.slide-no {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--zz-bg-canvas);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.slide-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.title {
  margin: 0;
  font-size: var(--zz-font-lg);
  font-weight: 600;
  color: var(--zz-text-primary);
}

.text {
  margin: 0;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
  line-height: 1.7;
  white-space: pre-wrap;
}

.empty {
  margin: 0;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}
</style>
