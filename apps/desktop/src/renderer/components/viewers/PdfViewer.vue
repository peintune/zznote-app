<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { t } from '../../i18n/zh-CN';
import { unwrap } from '../../lib/ipc';

const props = defineProps<{ relPath: string }>();
const emit = defineEmits<{ failed: [] }>();
const viewport = ref<HTMLDivElement>();
const canvas = ref<HTMLCanvasElement>();
const doc = shallowRef<PDFDocumentProxy>();
const page = ref(1);
const paintedPage = ref(0);
const zoom = ref(1);
const width = ref(0);
const loading = ref(true);
const problem = ref(false);
let observer: ResizeObserver | undefined;
let active: RenderTask | undefined;

onMounted(() => {
  if (!viewport.value) return;
  observer = new ResizeObserver(([entry]) => {
    width.value = Math.floor(entry?.contentRect.width ?? 0);
  });
  observer.observe(viewport.value);
});
onBeforeUnmount(() => observer?.disconnect());

function failed() {
  problem.value = true;
  loading.value = false;
  emit('failed');
}

watch(
  () => props.relPath,
  async (relPath, _, cleanup) => {
    let current = true;
    let dispose: (() => Promise<void>) | undefined;
    cleanup(() => {
      current = false;
      active?.cancel();
      void dispose?.().catch(() => undefined);
    });
    loading.value = true;
    problem.value = false;
    doc.value = undefined;
    page.value = 1;
    paintedPage.value = 0;
    zoom.value = 1;
    try {
      const [data, pdf] = await Promise.all([
        unwrap(window.zz.vault.readPreview({ relPath })),
        import('pdfjs-dist'),
      ]);
      if (!current) return;
      if (data.format !== 'pdf') throw new Error();
      pdf.GlobalWorkerOptions.workerSrc = new URL(pdfWorker, window.location.href).href;
      const task = pdf.getDocument({
        data: new Uint8Array(data.bytes),
        useWasm: false,
        cMapUrl: new URL('./pdf-assets/cmaps/', window.location.href).href,
        cMapPacked: true,
        standardFontDataUrl: new URL('./pdf-assets/standard_fonts/', window.location.href).href,
      });
      dispose = () => task.destroy();
      const document = await task.promise;
      if (current) doc.value = document;
    } catch {
      if (current) failed();
    }
  },
  { immediate: true },
);

watch(
  [doc, page, zoom, width],
  async ([document, number, scale, available], _, cleanup) => {
    if (!document || !available || !canvas.value) return;
    let current = true;
    let render: RenderTask | undefined;
    cleanup(() => {
      current = false;
      render?.cancel();
    });
    try {
      const previous = active;
      previous?.cancel();
      const [original] = await Promise.all([
        document.getPage(number),
        previous?.promise.catch(() => undefined),
      ]);
      const surface = canvas.value;
      if (!current || !surface) return;
      const originalSize = original.getViewport({ scale: 1 });
      const fit = Math.max(0.1, (available - 24) / originalSize.width);
      const view = original.getViewport({ scale: Math.min(fit, 1.4) * scale });
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(10_000_000 / (view.width * view.height)),
      );
      surface.width = Math.ceil(view.width * ratio);
      surface.height = Math.ceil(view.height * ratio);
      surface.style.width = `${view.width}px`;
      surface.style.height = `${view.height}px`;
      render = original.render({
        canvas: surface,
        viewport: view,
        transform: [ratio, 0, 0, ratio, 0, 0],
      });
      active = render;
      await render.promise;
      if (current) {
        paintedPage.value = number;
        loading.value = false;
      }
    } catch {
      if (current) failed();
    } finally {
      if (active === render) active = undefined;
    }
  },
  { flush: 'post' },
);

async function openExternal() {
  await window.zz.vault.openExternalFile({ relPath: props.relPath });
}
</script>

<template>
  <div class="pdf-viewer">
    <div v-if="doc && !problem" class="preview-bar">
      <button
        type="button"
        :aria-label="t('previewPrevious')"
        :disabled="page <= 1"
        @click="page--"
      >
        ‹
      </button>
      <output>{{ t('previewPageCount', { page, count: doc.numPages }) }}</output>
      <button
        type="button"
        :aria-label="t('previewNext')"
        :disabled="page >= doc.numPages"
        @click="page++"
      >
        ›
      </button>
      <span class="spacer" />
      <button
        type="button"
        :aria-label="t('previewZoomOut')"
        :disabled="zoom <= 0.5"
        @click="zoom -= 0.25"
      >
        −
      </button>
      <button
        type="button"
        :aria-label="t('previewZoomIn')"
        :disabled="zoom >= 2"
        @click="zoom += 0.25"
      >
        +
      </button>
    </div>
    <div ref="viewport" class="pdf-viewport">
      <p v-if="loading" role="status">{{ t('editorLoading') }}</p>
      <p v-else-if="problem" role="alert">
        {{ t('previewPdfError') }}
        <button type="button" class="text-link" @click="openExternal">
          {{ t('pptxOpenExternal') }}
        </button>
      </p>
      <canvas v-show="!loading && !problem" ref="canvas" :data-page="paintedPage" />
    </div>
  </div>
</template>

<style scoped>
.pdf-viewer {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.preview-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px 8px;
  font-size: var(--zz-font-sm);
}
.preview-bar button {
  min-width: 28px;
  height: 28px;
  border-radius: var(--zz-radius-sm);
  font-size: 17px;
}
.preview-bar button:hover:enabled {
  background: var(--zz-bg-hover);
}
.spacer {
  flex: 1;
}
.pdf-viewport {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--zz-bg-canvas);
  padding: 10px 0;
}
.pdf-viewport p {
  margin: 16px 12px;
  text-align: center;
  font-size: var(--zz-font-sm);
}
canvas {
  display: block;
  background: white;
  margin: 0 auto;
}
.text-link {
  text-decoration: underline;
  color: var(--zz-brand);
  margin-left: 8px;
}
</style>
