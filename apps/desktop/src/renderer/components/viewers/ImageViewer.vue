<!--
  图片查看器（PV-01）。

  手册 05 要求「缩放、旋转、显示 EXIF 信息」。
  本卡做**缩放与旋转**，EXIF 留给后续（需要解析 JPEG 的 APP1 段，约 100 行，
  且对 PNG/WebP 无意义，价值不高）。
-->
<script setup lang="ts">
import { computed, ref } from 'vue';

const props = defineProps<{ relPath: string }>();

const zoom = ref(1);
const rotation = ref(0);

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const STEP = 0.2;

const src = computed(() => `zznote-file://vault/${props.relPath}`);
const style = computed(() => ({
  transform: `scale(${zoom.value}) rotate(${rotation.value}deg)`,
}));

function zoomBy(delta: number): void {
  zoom.value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((zoom.value + delta).toFixed(2))));
}

function rotate(): void {
  rotation.value = (rotation.value + 90) % 360;
}

function reset(): void {
  zoom.value = 1;
  rotation.value = 0;
}
</script>

<template>
  <div class="image-viewer">
    <div class="canvas">
      <img :src="src" :style="style" alt="" />
    </div>

    <div class="toolbar">
      <button title="缩小" @click="zoomBy(-STEP)">−</button>
      <span class="zoom">{{ Math.round(zoom * 100) }}%</span>
      <button title="放大" @click="zoomBy(STEP)">+</button>
      <span class="sep" />
      <button title="旋转 90°" @click="rotate">⟳</button>
      <button title="重置" @click="reset">重置</button>
    </div>
  </div>
</template>

<style scoped>
.image-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-canvas);
}

.canvas {
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
  overflow: auto;
  padding: var(--zz-space-6);
}

img {
  max-width: 100%;
  max-height: 100%;
  transition: transform 0.12s ease;
  /* 棋盘格背景，透明 PNG 也能看清边界 */
  background-image:
    linear-gradient(45deg, var(--zz-bg-hover) 25%, transparent 25%),
    linear-gradient(-45deg, var(--zz-bg-hover) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, var(--zz-bg-hover) 75%),
    linear-gradient(-45deg, transparent 75%, var(--zz-bg-hover) 75%);
  background-size: 16px 16px;
  background-position:
    0 0,
    0 8px,
    8px -8px,
    -8px 0;
}

.toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--zz-space-1);
  padding: var(--zz-space-2);
  border-top: 1px solid var(--zz-border-subtle);
  background: var(--zz-bg-surface);
}

.toolbar button {
  min-width: 26px;
  height: 24px;
  padding: 0 var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.toolbar button:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.zoom {
  min-width: 48px;
  text-align: center;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  font-variant-numeric: tabular-nums;
}

.sep {
  width: 1px;
  height: 14px;
  margin: 0 var(--zz-space-1);
  background: var(--zz-border-subtle);
}
</style>
