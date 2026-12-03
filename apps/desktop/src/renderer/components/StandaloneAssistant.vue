<script setup lang="ts">
import type { IpcInput } from '@zznote/shared';
import { onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { applySavedAppearance } from '../lib/color-themes';
import { errorText, unwrap } from '../lib/ipc';
import { loadSession } from '../lib/session';
import { useAssistantShortcutStore } from '../stores/assistant-shortcut';
import { useVaultStore } from '../stores/vault';
import AskSidebar from './AskSidebar.vue';

const vault = useVaultStore();
const assistantShortcut = useAssistantShortcutStore();
const activeFile = ref<string | null>(null);
const visible = ref(!document.hidden);
const syncing = ref(true);
const error = ref('');
let refreshId = 0;

async function syncVault(): Promise<void> {
  const id = ++refreshId;
  syncing.value = true;
  try {
    const result = await unwrap(window.zz.vault.list({}));
    if (id !== refreshId) return;
    vault.vaults = result.vaults;
    vault.currentId = result.vaults.find((item) => item.active)?.id ?? null;
    activeFile.value = vault.currentId ? loadSession(vault.currentId).active : null;
    error.value = '';
  } catch (cause) {
    if (id !== refreshId) return;
    vault.currentId = null;
    activeFile.value = null;
    error.value = errorText(cause);
  } finally {
    if (id === refreshId) syncing.value = false;
  }
}

function onFocus(): void {
  applySavedAppearance();
  void assistantShortcut.refresh().catch(() => null);
  void syncVault();
}

function onVisibilityChange(): void {
  visible.value = !document.hidden;
  if (visible.value) onFocus();
}

function onStorage(event: StorageEvent): void {
  if (event.key === 'zznote.ui') applySavedAppearance();
  if (event.key === 'zznote.session') void syncVault();
}

async function command(input: IpcInput<'assistant.window'>): Promise<void> {
  try {
    await unwrap(window.zz.assistant.window(input));
  } catch (cause) {
    error.value = errorText(cause);
  }
}

function openFile(relPath: string, line?: number): void {
  if (vault.currentId) {
    void command({ action: 'open-file', vaultId: vault.currentId, relPath, line });
  }
}

onMounted(() => {
  window.addEventListener('focus', onFocus);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibilityChange);
  onFocus();
});
onBeforeUnmount(() => {
  refreshId += 1;
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('storage', onStorage);
  document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
  <main class="assistant-window">
    <header class="window-bar zz-drag">
      <span>{{ t('workspaceAssistant') }}</span>
      <span v-if="assistantShortcut.caption" class="window-shortcut">{{
        assistantShortcut.caption
      }}</span>
      <button
        v-if="!syncing && !vault.hasVault"
        type="button"
        class="zz-no-drag"
        @click="command({ action: 'open-vault' })"
      >
        {{ t('vaultOpen') }}
      </button>
    </header>
    <p v-if="error" class="window-error" role="alert">{{ error }}</p>
    <AskSidebar
      :visible="visible"
      :width="560"
      :standalone-active-path="activeFile"
      :syncing="syncing"
      standalone
      @close="command({ action: 'hide' })"
      @settings="command({ action: 'settings' })"
      @open="openFile"
    />
  </main>
</template>

<style scoped>
.assistant-window {
  --zz-ask-width: 100%;
  display: flex;
  flex-direction: column;
  height: 100%;
  border: 1px solid var(--zz-border-default);
}

.window-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 34px;
  padding: 0 14px;
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-sm);
}

.window-shortcut {
  margin-inline-start: auto;
  color: var(--zz-text-tertiary);
}

.window-bar button {
  color: var(--zz-brand);
}

.window-error {
  margin: 0 14px 4px;
  color: var(--zz-danger);
}

.assistant-window :deep(.ask-sidebar) {
  flex: 1 1 auto;
  padding: 0 8px 8px;
}
</style>
