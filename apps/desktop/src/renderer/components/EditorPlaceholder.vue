<!--
  编辑区占位（ED-02）：空状态与加载态共用。

  抽出来是因为它在 NoteEditor 里重复出现两次（无笔记 / 读取中），
  样式完全一样，只有文案不同。
-->
<script setup lang="ts">
defineProps<{ title?: string; hint: string }>();
</script>

<template>
  <div class="placeholder">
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
  color: var(--zz-text-tertiary);
}

.title {
  margin: 0;
  font-size: var(--zz-font-lg);
  color: var(--zz-text-secondary);
}

.hint {
  margin: 0;
  font-size: var(--zz-font-sm);
}
</style>
