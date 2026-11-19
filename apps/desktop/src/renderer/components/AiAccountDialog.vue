<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { t } from '../i18n/zh-CN';
import { useAccountStore } from '../stores/account';
import EmailSignIn from './EmailSignIn.vue';
import SettingsWallet from './SettingsWallet.vue';
const emit = defineEmits<{ close: []; changed: []; settings: [] }>();
const account = useAccountStore(),
  dialog = ref<HTMLDialogElement | null>(null);
let previous: HTMLElement | null = null;
onMounted(() => {
  previous = document.activeElement as HTMLElement;
  dialog.value?.showModal();
});
onBeforeUnmount(() => {
  dialog.value?.close();
  previous?.focus();
});
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="ai-account-dialog"
      aria-labelledby="ai-account-title"
      @cancel.prevent="emit('close')"
      @click="$event.target === dialog && emit('close')"
    >
      <div class="dialog-body">
        <header>
          <h2 id="ai-account-title">
            {{ account.status.value.signedIn ? t('creditsTitle') : t('creditsLoginTitle') }}
          </h2>
          <button :aria-label="t('creditsClose')" @click="emit('close')">×</button>
        </header>
        <EmailSignIn v-if="!account.status.value.signedIn" @signed-in="emit('changed')" />
        <template v-else
          ><div class="signed-account">
            <span>{{ account.status.value.email }}</span><button
              :disabled="account.busy.value"
              @click="account.logout()"
            >
              {{ t('creditsLogout') }}
            </button>
          </div>
          <SettingsWallet compact
        /></template>
        <button class="custom-settings" @click="emit('settings')">
          {{ t('creditsCustomModels') }}
        </button>
      </div>
    </dialog>
  </Teleport>
</template>
<style scoped>
.ai-account-dialog {
  width: min(560px, calc(100vw - 48px));
  max-height: 86vh;
  box-sizing: border-box;
  border: 1px solid var(--zz-border-default);
  border-radius: 16px;
  padding: 0;
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  box-shadow: var(--zz-shadow-lg);
}
.ai-account-dialog::backdrop {
  background: color-mix(in srgb, var(--zz-text-primary) 35%, transparent);
}
.dialog-body {
  padding: 24px;
}
header,
.signed-account {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
h2 {
  margin: 0;
  font-size: 20px;
  font-family: var(--zz-font-heading);
}
header {
  margin-bottom: 24px;
}
button {
  border: 1px solid var(--zz-border-default);
  border-radius: 7px;
  padding: 7px 10px;
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  cursor: pointer;
  font-size: 12px;
}
button:disabled {
  opacity: 0.5;
}
button:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
.signed-account {
  font-size: 12px;
  overflow-wrap: anywhere;
}
.custom-settings {
  margin-top: 18px;
  width: 100%;
  border-style: dashed;
  color: var(--zz-text-secondary);
}
</style>
