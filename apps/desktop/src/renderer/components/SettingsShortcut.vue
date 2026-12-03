<script setup lang="ts">
import { ASSISTANT_ACCELERATOR, DEFAULT_ACCELERATOR } from '@zznote/shared';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { acceleratorFromKeyboard, formatAccelerator } from '../lib/accelerator-capture';
import { useAssistantShortcutStore } from '../stores/assistant-shortcut';

const props = defineProps<{ kind: 'assistant' | 'capture' }>();
const isAssistant = props.kind === 'assistant';
const assistant = useAssistantShortcutStore();
const api = isAssistant
  ? { getPrefs: assistant.refresh, setPrefs: assistant.update }
  : window.zz.capture;
const enabled = ref(true);
const accelerator = ref(isAssistant ? ASSISTANT_ACCELERATOR : DEFAULT_ACCELERATOR);
const registered = ref(false);
const saving = ref(false);
const loaded = ref(false);
/** 正在录入：下一次按下的组合键会成为新的快捷键。 */
const recording = ref(false);
/** 录入时按住的修饰键（只按修饰键时给用户看「正在录入…」的进度）。 */
const error = ref('');

const mac = navigator.userAgent.includes('Macintosh');
const shown = computed(() => formatAccelerator(accelerator.value, mac));

async function load(): Promise<void> {
  const result = await api.getPrefs({}).catch(() => null);
  if (result?.ok) {
    enabled.value = result.data.globalShortcut;
    accelerator.value = result.data.accelerator;
    registered.value = result.data.registered;
    loaded.value = true;
  }
}

async function save(input: { globalShortcut?: boolean; accelerator?: string }): Promise<void> {
  saving.value = true;
  error.value = '';
  try {
    const result = await api.setPrefs(input).catch(() => null);
    if (result?.ok) {
      enabled.value = result.data.globalShortcut;
      accelerator.value = result.data.accelerator;
      registered.value = result.data.registered;
    } else {
      error.value = isAssistant && result ? result.error.message : t('captureSettingSaveFailed');
      await load();
    }
  } finally {
    saving.value = false;
  }
}

function toggle(): void {
  void save({ globalShortcut: enabled.value });
}

function startRecording(): void {
  recording.value = true;
  error.value = '';
  window.addEventListener('keydown', onRecordKey, true);
}

function stopRecording(): void {
  recording.value = false;
  window.removeEventListener('keydown', onRecordKey, true);
}

function onRecordKey(event: KeyboardEvent): void {
  // 录入期间把按键拦下来，否则 Esc、Tab 之类会去触发页面上别的东西。
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') {
    stopRecording();
    return;
  }
  const next = acceleratorFromKeyboard(event);
  // 只按了修饰键、或组合不合法：继续等，不保存。
  if (next === null) return;
  stopRecording();
  if (next === accelerator.value) return;
  void save({ accelerator: next });
}

onMounted(load);
onBeforeUnmount(stopRecording);
</script>

<template>
  <section class="shortcut-setting" :data-shortcut="kind">
    <h2>{{ t(isAssistant ? 'assistantShortcutTitle' : 'captureSettingTitle') }}</h2>
    <label class="toggle">
      <input v-model="enabled" type="checkbox" :disabled="!loaded || saving" @change="toggle" />
      <span>{{ t(isAssistant ? 'assistantShortcutEnabled' : 'captureSettingShortcut') }}</span>
    </label>

    <div class="shortcut-row">
      <span class="label">{{ t('captureSettingKeyLabel') }}</span>
      <kbd class="keys" :class="{ recording }">
        {{ recording ? t('captureSettingRecording') : shown }}
      </kbd>
      <button
        type="button"
        class="change"
        :disabled="!loaded || saving || (!isAssistant && !enabled)"
        @click="recording ? stopRecording() : startRecording()"
      >
        {{ recording ? t('captureSettingCancel') : t('captureSettingChange') }}
      </button>
    </div>

    <p class="hint">{{ t(isAssistant ? 'assistantShortcutHint' : 'captureSettingHint') }}</p>
    <p v-if="loaded && enabled && !registered && !error" class="warn" role="alert">
      {{ t(isAssistant ? 'assistantShortcutTaken' : 'captureSettingTaken') }}
    </p>
    <p v-if="error" class="warn" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.shortcut-setting {
  margin-top: 24px;
}

.shortcut-setting h2 {
  margin: 0 0 12px;
  font-size: var(--zz-font-lg);
  font-weight: 600;
}

.toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  width: fit-content;
  font-weight: 500;
  cursor: pointer;
}

.toggle input {
  margin: 0;
  accent-color: var(--zz-brand);
}

.hint,
.warn {
  margin: 4px 0 0;
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.warn {
  color: var(--zz-warning);
}

.shortcut-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.label {
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.keys {
  min-width: 150px;
  padding: 4px 10px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-canvas);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--zz-font-sm);
  text-align: center;
}

.keys.recording {
  border-color: var(--zz-brand);
  color: var(--zz-brand);
}

.change {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-surface);
  font-size: var(--zz-font-sm);
  cursor: pointer;
}

.change:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
