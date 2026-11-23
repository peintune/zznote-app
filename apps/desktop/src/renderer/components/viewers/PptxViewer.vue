<script setup lang="ts">
import { ref } from 'vue';
import type { IpcOutput } from '@zznote/shared';

import { t } from '../../i18n/zh-CN';
import { errorText, unwrap } from '../../lib/ipc';
import PresentationPages from './PresentationPages.vue';

const props = defineProps<{ relPath: string }>();
const openError = ref('');
const useFallback = ref(false);
const fallback = ref<IpcOutput<'vault.readDoc'>>();

async function showFallback() {
  useFallback.value = true;
  const result = await window.zz.vault.readDoc({ relPath: props.relPath });
  if (result.ok) fallback.value = result.data;
}

async function openPresentation() {
  openError.value = '';
  try {
    const result = await unwrap(window.zz.vault.openExternalFile({ relPath: props.relPath }));
    if (!result.opened) openError.value = t('pptxOpenError');
  } catch (cause) {
    openError.value = errorText(cause);
  }
}
</script>

<template>
  <div class="pptx-viewer">
    <p v-if="openError" role="alert">{{ openError }}</p>
    <PresentationPages v-if="!useFallback" :rel-path="relPath" @failed="showFallback">
      <template #actions>
        <button type="button" class="open-presentation" @click="openPresentation">
          {{ t('pptxOpenExternal') }}
        </button>
      </template>
    </PresentationPages>
    <template v-else>
      <div class="preview-heading">
        <span>{{ t('previewSlideFallback') }}</span>
        <button type="button" class="open-presentation" @click="openPresentation">
          {{ t('pptxOpenExternal') }}
        </button>
      </div>
      <div class="slides">
        <img
          v-if="fallback?.thumbnail"
          class="thumbnail"
          :alt="t('pptxFirstSlide')"
          :src="`data:image/png;base64,${fallback.thumbnail}`"
        />
        <section v-for="(parts, index) in fallback?.slides" :key="index" class="slide">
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
    </template>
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

.preview-heading {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 16px;
  justify-content: space-between;
  padding: 6px 16px;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-secondary);
}
.open-presentation {
  color: var(--zz-brand);
  font-size: var(--zz-font-xs);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.thumbnail {
  display: block;
  width: min(840px, 100%);
  height: auto;
  align-self: center;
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
