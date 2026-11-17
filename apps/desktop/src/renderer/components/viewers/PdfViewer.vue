<!--
  PDF 查看器（PV-03）。

  用 Chromium 内置的 PDF 查看器：Electron 里的 `<iframe>`/`<embed>` 指向 `zznote-file://`
  就能调起它，自带滚动、缩放、页码、搜索、文字选择与复制。

  为什么不用 pdf.js：`pdfjs-dist` 解包 37MB（含 worker、字体、CMap），
  而我们能拿到的一切（渲染、搜索、选择）Chromium 已经提供，且性能更好。
  代价是**样式不可定制**（工具栏是 Chromium 的），以及「缩略图侧栏」依赖它自带的实现。
-->
<script setup lang="ts">
import { computed } from 'vue';

import { t } from '../../i18n/zh-CN';

const props = defineProps<{ relPath: string }>();

/**
 * 用 `zznote-file://` 协议加载。
 *
 * 加 `#toolbar=1&navpanes=1` 让 Chromium 显示工具栏与缩略图侧栏；
 * `#view=FitH` 让页面宽度自适应（默认是 100% 缩放，宽页面要横向滚动）。
 */
const src = computed(() => {
  const encoded = props.relPath
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `zznote-file://vault/${encoded}#toolbar=1&navpanes=1&view=FitH`;
});
</script>

<template>
  <div class="pdf-viewer">
    <p class="hint">
      {{ t('pdfHint') }}
    </p>
    <!--
      用 <embed> 而不是 <iframe>：Chromium 的 PDF 查看器在 embed 里占满容器更稳定，
      iframe 偶尔会在容器高度变化时留白。
    -->
    <embed class="frame" type="application/pdf" :src="src" />
  </div>
</template>

<style scoped>
.pdf-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-canvas);
}

.hint {
  flex: 0 0 auto;
  margin: 0;
  padding: 4px var(--zz-space-3);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  border-bottom: 1px solid var(--zz-border-subtle);
  background: var(--zz-bg-surface);
}

.frame {
  flex: 1;
  min-height: 0;
  width: 100%;
  border: none;
}
</style>
