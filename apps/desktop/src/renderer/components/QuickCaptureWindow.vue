<!--
  全局快速记录小窗（ED-08）。按配置的快捷键唤出，回车保存并收起。

  这个页面跑在独立的 BrowserWindow 里（`index.html?view=capture`），没有 Pinia、
  没有文件树，只通过 `window.zz.capture.*` 与主进程说话。

  取舍：
  - 保存成功后**立即收起**，不弹「已保存」提示。小窗的价值是「记完就走」，
    多一个确认只会让人多等一下。失败时才留在窗口里显示原因，文字不丢。
  - 没有笔记库时不能记（没有地方放），直接说明原因，而不是让用户输入完才报错。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { formatAccelerator } from '../lib/accelerator-capture';
import { canSubmitCapture, captureKeyAction, CAPTURE_MAX_CHARS } from '../lib/capture-submit';
import { friendlyError } from '../lib/error-messages';

const text = ref('');
const input = ref<HTMLTextAreaElement | null>(null);
const composing = ref(false);
const busy = ref(false);
const error = ref('');
const hasVault = ref(true);
const vaultName = ref<string | null>(null);
const shortcut = ref<{ accelerator: string; enabled: boolean; registered: boolean }>();
const mac = navigator.userAgent.includes('Macintosh');
const shortcutHint = computed(() => {
  if (!shortcut.value) return '';
  const { accelerator, enabled, registered } = shortcut.value;
  const key = formatAccelerator(accelerator, mac);
  if (!enabled) return t('captureGlobalDisabled', { key });
  if (!registered) return t('captureGlobalUnavailable', { key });
  return t('captureGlobalHint', { key });
});

async function refreshState(): Promise<void> {
  const result = await window.zz.capture.state({}).catch(() => null);
  if (!result?.ok) return;
  hasVault.value = result.data.hasVault;
  vaultName.value = result.data.vaultName;
  shortcut.value = {
    accelerator: result.data.accelerator,
    enabled: result.data.shortcutEnabled,
    registered: result.data.shortcutRegistered,
  };
}

async function focusInput(): Promise<void> {
  await nextTick();
  input.value?.focus();
}

/** 每次被唤出时刷新快捷键状态并聚焦输入框。 */
async function onShown(): Promise<void> {
  await refreshState();
  await focusInput();
}

async function hide(): Promise<void> {
  await window.zz.capture.hide({}).catch(() => null);
}

async function submit(): Promise<void> {
  if (busy.value || !hasVault.value || !canSubmitCapture(text.value)) return;
  if (text.value.length > CAPTURE_MAX_CHARS) {
    error.value = t('captureTooLong');
    return;
  }
  busy.value = true;
  error.value = '';
  const result = await window.zz.capture.append({ text: text.value }).catch(() => null);
  busy.value = false;
  if (result?.ok) {
    text.value = '';
    await hide();
    return;
  }
  // 失败：留在窗口里，文字不丢，让用户能再试或复制走。
  error.value = result
    ? friendlyError(result.error.code, result.error.message)
    : t('captureFailed');
  await focusInput();
}

function onKeydown(event: KeyboardEvent): void {
  const action = captureKeyAction(event, composing.value);
  if (action === 'submit') {
    event.preventDefault();
    void submit();
  } else if (action === 'cancel') {
    event.preventDefault();
    text.value = '';
    error.value = '';
    void hide();
  }
  // 'newline' 交给 textarea 默认行为。
}

let off: (() => void) | null = null;
onMounted(() => {
  off = window.zz.capture.onShown(() => void onShown());
  void onShown();
});
onBeforeUnmount(() => off?.());
</script>

<template>
  <main class="capture zz-drag">
    <header class="head">
      <span class="title">{{ t('captureTitle') }}</span>
      <span v-if="vaultName" class="where">{{ t('captureWhere', { name: vaultName }) }}</span>
    </header>
    <p v-if="shortcutHint" class="shortcut-hint">{{ shortcutHint }}</p>

    <p v-if="!hasVault" class="notice" role="alert">{{ t('captureNoVault') }}</p>
    <textarea
      v-else
      ref="input"
      v-model="text"
      class="field zz-no-drag"
      rows="3"
      :placeholder="t('capturePlaceholder')"
      :aria-label="t('captureTitle')"
      :disabled="busy"
      @keydown="onKeydown"
      @compositionstart="composing = true"
      @compositionend="composing = false"
    />

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <footer class="foot">
      <span class="keys">{{ t('captureKeys') }}</span>
      <button
        v-if="hasVault"
        class="save zz-no-drag"
        :disabled="busy || !canSubmitCapture(text)"
        @click="submit"
      >
        {{ t('captureSave') }}
      </button>
    </footer>
  </main>
</template>

<style scoped>
.capture {
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  height: 100vh;
  padding: 12px 14px;
  background: var(--zz-bg-surface);
  border: 1px solid var(--zz-border-default);
  color: var(--zz-text-primary);
}

.head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--zz-font-sm);
}

.title {
  font-weight: 600;
}

.where {
  color: var(--zz-text-tertiary);
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.field {
  flex: 1;
  min-height: 0;
  resize: none;
  padding: 8px 10px;
  font: inherit;
  line-height: 1.6;
  color: inherit;
  background: var(--zz-bg-canvas);
  border: 1px solid var(--zz-border-default);
  border-radius: 6px;
}

.field:focus-visible {
  outline: none;
  border-color: var(--zz-brand);
}

.notice,
.error,
.shortcut-hint {
  margin: 0;
  font-size: var(--zz-font-sm);
}

.shortcut-hint {
  color: var(--zz-text-secondary);
}

.notice {
  flex: 1;
  color: var(--zz-text-secondary);
}

.error {
  color: var(--zz-danger);
}

.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.keys {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.save {
  height: 28px;
  padding: 0 14px;
  color: var(--zz-text-inverse);
  background: var(--zz-brand);
  border-radius: 6px;
  cursor: pointer;
}

.save:disabled {
  opacity: 0.45;
  cursor: default;
}

.save:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
</style>
