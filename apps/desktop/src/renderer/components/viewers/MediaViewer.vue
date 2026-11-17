<!--
  音视频查看器（PV-01）。

  用原生 `<audio>` / `<video>`：Electron 内置 Chromium 已支持常见格式，
  引播放器库（video.js 之类）对「播放一个本地文件」没有额外价值。
-->
<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ relPath: string; kind: 'audio' | 'video' }>();

const src = computed(() => `zznote-file://vault/${props.relPath}`);
</script>

<template>
  <div class="media-viewer">
    <video v-if="kind === 'video'" :src="src" controls preload="metadata" />
    <audio v-else :src="src" controls preload="metadata" />
    <p class="name">
      {{ relPath }}
    </p>
  </div>
</template>

<style scoped>
.media-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--zz-space-4);
  padding: var(--zz-space-6);
  background: var(--zz-bg-canvas);
}

video {
  max-width: 100%;
  max-height: 80%;
  border-radius: var(--zz-radius-md);
  background: #000;
}

audio {
  width: min(520px, 80vw);
}

.name {
  margin: 0;
  max-width: 80%;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
