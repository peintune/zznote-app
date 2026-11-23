<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { t } from '../../i18n/zh-CN';
import { unwrap } from '../../lib/ipc';

const props = defineProps<{ relPath: string }>();
const emit = defineEmits<{ failed: [] }>();
const frame = ref<HTMLIFrameElement>();
const count = ref(0);
const current = ref(0);
let alive = true;
let ready = false;
let preview: { format: string; bytes: ArrayBuffer } | undefined;
let timer: ReturnType<typeof setTimeout>;

function send() {
  if (!alive || !ready || !preview || !frame.value?.contentWindow) return;
  frame.value.contentWindow.postMessage({ type: 'zznote-presentation-open', ...preview }, '*', [
    preview.bytes,
  ]);
  preview = undefined;
}

function go(index: number) {
  if (index < 0 || index >= count.value) return;
  frame.value?.contentWindow?.postMessage({ type: 'zznote-presentation-go', index }, '*');
}

function receive(event: MessageEvent) {
  if (event.source !== frame.value?.contentWindow || event.origin !== 'null') return;
  const data = event.data;
  switch (data?.type) {
    case 'zznote-presentation-ready':
      ready = true;
      send();
      break;
    case 'zznote-presentation-position':
      if (
        !Number.isSafeInteger(data.count) ||
        !Number.isSafeInteger(data.index) ||
        data.index < 0 ||
        data.index >= data.count
      )
        return;
      clearTimeout(timer);
      count.value = data.count;
      current.value = data.index;
      break;
    case 'zznote-presentation-failed':
      emit('failed');
  }
}

onMounted(async () => {
  window.addEventListener('message', receive);
  timer = setTimeout(() => emit('failed'), 18000);
  try {
    const data = await unwrap(window.zz.vault.readPreview({ relPath: props.relPath }));
    if (!alive) return;
    if (data.format !== 'pptx' && data.format !== 'html') throw new Error();
    const { buffer, byteOffset, byteLength } = data.bytes;
    preview = {
      format: data.format,
      bytes:
        byteLength === buffer.byteLength
          ? buffer
          : buffer.slice(byteOffset, byteOffset + byteLength),
    };
    send();
  } catch {
    if (alive) emit('failed');
  }
});
onBeforeUnmount(() => {
  alive = false;
  preview = undefined;
  clearTimeout(timer);
  window.removeEventListener('message', receive);
});
</script>

<template>
  <div class="presentation-pages">
    <div class="preview-heading">
      <div v-if="count" class="slide-nav">
        <button
          type="button"
          :aria-label="t('previewPrevious')"
          :disabled="current === 0"
          @click="go(current - 1)"
        >
          ‹
        </button>
        <output>{{ t('previewPageCount', { page: current + 1, count }) }}</output>
        <button
          type="button"
          :aria-label="t('previewNext')"
          :disabled="current >= count - 1"
          @click="go(current + 1)"
        >
          ›
        </button>
      </div>
      <slot name="actions" />
    </div>
    <p v-if="!count" role="status">{{ t('editorLoading') }}</p>
    <div class="presentation-stage">
      <iframe
        ref="frame"
        title="PowerPoint"
        src="zznote-file://presentation/presentation.html"
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
      />
    </div>
  </div>
</template>

<style scoped>
.presentation-pages {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.preview-heading,
.slide-nav {
  display: flex;
  align-items: center;
  gap: 8px;
}
.preview-heading {
  justify-content: space-between;
  min-height: 36px;
  padding: 4px 12px;
  font-size: var(--zz-font-xs);
}
.preview-heading > :last-child {
  margin-inline-start: auto;
}
.slide-nav button {
  min-width: 28px;
  height: 28px;
  border-radius: var(--zz-radius-sm);
  font-size: 17px;
}
.slide-nav button:hover:not(:disabled) {
  background: var(--zz-bg-selected);
}
.presentation-pages p {
  margin: 14px 16px;
  font-size: var(--zz-font-sm);
}
.presentation-stage {
  position: relative;
  flex: 1;
  min-height: 0;
}
iframe {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
}
</style>
