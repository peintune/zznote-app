<!--
  图片灯箱（ED-03）。

  点击编辑器里的图片全屏查看。只做「放大看 + Esc 关闭」，
  不做缩放/旋转/切图——那是相册的需求，笔记里点开看一眼就够。
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';

import { assetUrl } from '../lib/assets';

const props = defineProps<{ src: string; alt: string }>();
const emit = defineEmits<{ close: [] }>();

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="lightbox" @click="emit('close')">
    <img :src="assetUrl(props.src)" :alt="props.alt" @click.stop />
    <p v-if="props.alt" class="caption">
      {{ props.alt }}
    </p>
  </div>
</template>

<style scoped>
.lightbox {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--zz-space-3);
  padding: 5vh 5vw;
  background: rgba(0, 0, 0, 0.82);
  cursor: zoom-out;
}

img {
  max-width: 100%;
  max-height: 88vh;
  object-fit: contain;
  border-radius: var(--zz-radius-md);
  box-shadow: var(--zz-shadow-lg);
  cursor: default;
}

.caption {
  margin: 0;
  max-width: 80vw;
  color: rgba(255, 255, 255, 0.72);
  font-size: var(--zz-font-sm);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
