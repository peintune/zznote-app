<!--
  兜底查看器（PV-01）。

  手册 05：「信息卡：图标、大小、修改时间、用系统应用打开、在文件夹中显示」。
  最后两项需要主进程能力（`shell.openPath` / `showItemInFolder`），
  本卡先展示信息，按钮留到 PLT/REL 阶段补通道（见 ADR 0021 遗留）。
-->
<script setup lang="ts">
import { computed } from 'vue';

import { t } from '../../i18n/zh-CN';
import { formatSize, resolveViewer } from '../../lib/viewers';
import ZzIcon from '../ZzIcon.vue';

const props = defineProps<{
  relPath: string;
  size: number;
  mtimeMs: number;
}>();

const viewer = computed(() => resolveViewer(props.relPath));

const modified = computed(() => {
  const date = new Date(props.mtimeMs);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN');
});
</script>

<template>
  <div class="fallback">
    <div class="card">
      <ZzIcon name="file" :size="28" class="icon" />
      <p class="name">
        {{ relPath }}
      </p>
      <dl>
        <dt>{{ t('viewerType') }}</dt>
        <dd>{{ viewer.label }}</dd>
        <dt>{{ t('viewerSize') }}</dt>
        <dd>{{ formatSize(size) }}</dd>
        <dt>{{ t('viewerModified') }}</dt>
        <dd>{{ modified }}</dd>
      </dl>
      <p class="hint">
        {{ t('viewerFallbackHint') }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.fallback {
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: var(--zz-space-8);
  background: var(--zz-bg-canvas);
  overflow-y: auto;
}

.card {
  width: min(420px, 100%);
  padding: var(--zz-space-6);
  border-radius: var(--zz-radius-lg);
  background: var(--zz-bg-surface);
  border: 1px solid var(--zz-border-subtle);
  text-align: center;
}

.icon {
  margin: 0 auto var(--zz-space-3);
  color: var(--zz-text-tertiary);
}

.name {
  margin: 0 0 var(--zz-space-4);
  font-size: var(--zz-font-lg);
  color: var(--zz-text-primary);
  word-break: break-all;
}

dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--zz-space-2) var(--zz-space-4);
  margin: 0 0 var(--zz-space-4);
  text-align: left;
  font-size: var(--zz-font-sm);
}

dt {
  color: var(--zz-text-tertiary);
}

dd {
  margin: 0;
  color: var(--zz-text-secondary);
  word-break: break-all;
}

.hint {
  margin: 0;
  padding-top: var(--zz-space-3);
  border-top: 1px solid var(--zz-border-subtle);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  line-height: 1.7;
}
</style>
