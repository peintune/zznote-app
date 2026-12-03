import type { IpcInput, IpcOutput } from '@zznote/shared';
import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { acceleratorFromKeyboard, formatAccelerator } from '../lib/accelerator-capture';

export const useAssistantShortcutStore = defineStore('assistant-shortcut', () => {
  const prefs = ref<IpcOutput<'assistant.getShortcut'> | null>(null);
  let revision = 0;
  const accept = (current: IpcOutput<'assistant.getShortcut'>) => {
    revision += 1;
    prefs.value = current;
  };
  onScopeDispose(window.zz.assistant.onShortcutChanged(accept));
  const label = computed(() =>
    prefs.value
      ? formatAccelerator(prefs.value.accelerator, navigator.userAgent.includes('Macintosh'))
      : '',
  );
  const caption = computed(() => {
    if (!prefs.value) return '';
    if (!prefs.value.globalShortcut) return t('assistantShortcutDisabled');
    return t(prefs.value.registered ? 'assistantShortcutActive' : 'assistantShortcutUnavailable', {
      key: label.value,
    });
  });

  async function refresh() {
    const started = revision;
    const result = await window.zz.assistant.getShortcut({});
    if (result.ok && started === revision) prefs.value = result.data;
    return result;
  }

  async function update(input: IpcInput<'assistant.setShortcut'>) {
    const result = await window.zz.assistant.setShortcut(input);
    if (result.ok) accept(result.data);
    return result;
  }

  function matches(event: KeyboardEvent): boolean {
    return Boolean(
      !event.isComposing &&
      prefs.value?.globalShortcut &&
        !prefs.value.registered &&
      acceleratorFromKeyboard(event) === prefs.value.accelerator,
    );
  }

  return { prefs, label, caption, refresh, update, matches };
});
