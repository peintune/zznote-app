<!--
  源码视图（ED-02）：等宽 textarea，直接编辑 Markdown 原文。

  为什么用 textarea 而不是 CodeMirror 6：
  本卡只需要「看到并修改 Markdown」，没有语法高亮/折叠/多光标需求。
  CodeMirror 会额外引入 300KB+ 与新的状态同步面；等真有高亮需求（ED-04/ED-05 提到 CodeMirror）
  时再换，届时只需替换这个组件。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const area = ref<HTMLTextAreaElement | null>(null);

onMounted(() => {
  area.value?.focus();
});

/** 滚动到指定字符偏移并选中，供查找替换与大纲跳转使用。 */
function reveal(offset: number, length = 0): void {
  const element = area.value;
  if (!element) return;
  element.focus();
  element.setSelectionRange(offset, offset + length);
  // 按行号估算滚动位置：正文行高固定 1.85 × 13px ≈ 24px，够准确且不需要逐字测量。
  const line = element.value.slice(0, offset).split('\n').length;
  element.scrollTop = Math.max(0, (line - 3) * 24);
}

/** 行号转字符偏移，供大纲点击使用。 */
function offsetOfLine(line: number): number {
  const lines = props.modelValue.split('\n');
  let offset = 0;
  for (let index = 0; index < line - 1 && index < lines.length; index += 1) {
    offset += (lines[index]?.length ?? 0) + 1;
  }
  return offset;
}

defineExpose({ reveal, offsetOfLine });
</script>

<template>
  <textarea
    ref="area"
    class="source resize-none"
    spellcheck="false"
    :value="modelValue"
    @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
  />
</template>

<style scoped>
/* 源码模式独占：铺满整个编辑区 */
.source {
  flex: 1;
  min-width: 0;
  padding: var(--zz-space-6) var(--zz-space-5);
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--zz-text-primary);
  font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
  font-size: var(--zz-font-md);
  line-height: 1.85;
  tab-size: 2;
}

.source:only-child {
  max-width: 832px;
  margin-inline: auto;
  padding: 32px clamp(20px, 5cqw, 48px);
  border-inline: 1px solid var(--zz-border-subtle);
  background: var(--zz-bg-surface);
}

/*
  分栏模式：源码固定在左半（UI-04）。
  用 min-width: 0 而不是 flex-basis 百分比：编辑器内容很宽时 flex 会按
  内容撑开，右侧预览被挤到看不见——这是「分栏后右边什么都没有」的常见原因。
*/
.source:not(:only-child) {
  flex: 0 0 50%;
  width: 50%;
  min-width: 0;
  border-right: 1px solid var(--zz-border-subtle);
  background: var(--zz-bg-canvas);
}
</style>
