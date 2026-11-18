<!--
  公式编辑面板（ED-07）。

  点击编辑器里的公式后弹出：上面是 LaTeX 输入框，下面是 KaTeX 实时预览。
  Enter（行内）或 Cmd/Ctrl+Enter（块级）确认，Esc 取消。

  为什么不直接在公式节点上原地编辑：公式节点是原子节点（atom），内部没有可编辑的文本，
  原地输入要自己写一整套光标逻辑；弹面板是 Typora、Notion 的通行做法，成本小得多。
-->
<script setup lang="ts">
import katex from 'katex';
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';

const props = defineProps<{
  /** 弹出位置（视口坐标）。 */
  x: number;
  y: number;
  kind: 'inline' | 'block';
  latex: string;
}>();

const emit = defineEmits<{
  confirm: [latex: string];
  remove: [];
  close: [];
}>();

const draft = ref(props.latex);
const root = ref<HTMLElement | null>(null);
const input = ref<HTMLTextAreaElement | null>(null);
const position = ref({ left: `${props.x}px`, top: `${props.y}px` });

/**
 * 预览：KaTeX 直接渲染成 HTML 字符串。
 *
 * 安全：KaTeX 的输出是它自己生成的受控 HTML（不含用户原样文本里的标签），
 * `throwOnError: false` 时出错也只是把原文当文本包进 `<span class="katex-error">`，
 * 并会转义。`trust` 保持默认的 false，所以 `\href`、`\includegraphics` 这类命令不会生效。
 */
const preview = computed(() => {
  const source = draft.value.trim();
  if (!source) return { html: '', error: false };
  try {
    return {
      html: katex.renderToString(source, {
        throwOnError: true,
        displayMode: props.kind === 'block',
        strict: false,
      }),
      error: false,
    };
  } catch {
    return { html: '', error: true };
  }
});

onMounted(async () => {
  await nextTick();
  const element = root.value;
  if (element) {
    const rect = element.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 12;
    const maxY = window.innerHeight - rect.height - 12;
    position.value = {
      left: `${Math.max(12, Math.min(props.x, maxX))}px`,
      top: `${Math.max(12, Math.min(props.y, maxY))}px`,
    };
  }
  input.value?.focus();
  input.value?.select();
  window.addEventListener('pointerdown', onOutside, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onOutside, true);
});

function onOutside(event: PointerEvent): void {
  if (root.value && event.target instanceof Node && root.value.contains(event.target)) return;
  // 点到面板外面视为确认：丢掉输入比保存一个半成品更让人意外。
  submit();
}

function submit(): void {
  const next = draft.value.trim();
  // 清空等于删除公式；空的公式节点没有意义。
  if (!next) emit('remove');
  else emit('confirm', next);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }
  if (event.key !== 'Enter') return;
  // 块级公式允许多行，Enter 换行；行内公式没有换行，Enter 直接确认。
  if (props.kind === 'block' && !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  submit();
}
</script>

<template>
  <div ref="root" class="math-editor" :style="position" @keydown.stop="onKeydown">
    <textarea
      ref="input"
      v-model="draft"
      class="source resize-none"
      :rows="props.kind === 'block' ? 4 : 2"
      spellcheck="false"
      :placeholder="t('mathPlaceholder')"
      :aria-label="t('mathInputLabel')"
    />
    <div class="preview" :class="{ error: preview.error }" aria-live="polite">
      <!-- eslint-disable-next-line vue/no-v-html -- KaTeX 受控输出，trust 关闭，见上方注释 -->
      <span v-if="preview.html" v-html="preview.html" />
      <span v-else-if="preview.error" class="hint">{{ t('mathError') }}</span>
      <span v-else class="hint">{{ t('mathEmpty') }}</span>
    </div>
    <div class="actions">
      <button type="button" class="danger" @click="emit('remove')">{{ t('mathRemove') }}</button>
      <span class="spacer" />
      <button type="button" @click="emit('close')">{{ t('commonCancel') }}</button>
      <button type="button" class="primary" @click="submit">{{ t('mathConfirm') }}</button>
    </div>
  </div>
</template>

<style scoped>
.math-editor {
  position: fixed;
  z-index: 160;
  display: flex;
  flex-direction: column;
  gap: var(--zz-space-2);
  width: 360px;
  max-width: calc(100vw - 24px);
  padding: var(--zz-space-3);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-overlay);
  box-shadow: var(--zz-shadow-md);
}

.source {
  box-sizing: border-box;
  width: 100%;
  padding: var(--zz-space-2);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--zz-font-md);
  line-height: 1.5;
  resize: vertical;
}

.source:focus {
  outline: none;
  border-color: var(--zz-brand);
}

.preview {
  min-height: 40px;
  max-height: 160px;
  padding: var(--zz-space-2);
  overflow: auto;
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-canvas);
  color: var(--zz-text-primary);
  text-align: center;
}

.preview.error {
  outline: 1px solid var(--zz-danger);
}

.hint {
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-sm);
}

.actions {
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
}

.spacer {
  flex: 1;
}

button {
  padding: 4px var(--zz-space-3);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: transparent;
  color: var(--zz-text-primary);
  font-family: inherit;
  font-size: var(--zz-font-md);
  cursor: pointer;
}

button:hover {
  background: var(--zz-bg-hover);
}

button.primary {
  border-color: var(--zz-brand);
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
}

button.primary:hover {
  background: var(--zz-brand-hover);
}

button.danger {
  border-color: transparent;
  color: var(--zz-text-secondary);
}
</style>
