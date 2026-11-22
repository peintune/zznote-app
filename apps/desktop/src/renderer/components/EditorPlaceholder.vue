<!--
  编辑区占位（ED-02）：空状态与加载态共用。

  抽出来是因为它在 NoteEditor 里重复出现两次（无笔记 / 读取中），
  样式完全一样，只有文案不同。
-->
<script setup lang="ts">
import ZzIcon from './ZzIcon.vue';

defineProps<{ title?: string; hint: string }>();
</script>

<template>
  <div class="placeholder" :role="title ? undefined : 'status'">
    <span v-if="title" class="placeholder-icon"><ZzIcon name="note" :size="23" /></span>
    <p v-if="title" class="title">
      {{ title }}
    </p>
    <p class="hint">
      {{ hint }}
    </p>
  </div>
</template>

<style scoped>
.placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--zz-space-1);
  padding: var(--zz-space-6);
  text-align: center;
  color: var(--zz-text-secondary);
}

.title {
  margin: 0;
  font-size: var(--zz-font-xl);
  color: var(--zz-text-primary);
  font-weight: 600;
}

.placeholder-icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  margin-bottom: var(--zz-space-2);
  border-radius: var(--zz-radius-lg);
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

.hint {
  margin: 0;
  font-size: var(--zz-font-sm);
}
</style>
