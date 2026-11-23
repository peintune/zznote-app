<script setup lang="ts">
import { onMounted } from 'vue';

import { t } from '../i18n/zh-CN';
import { useAccountStore } from '../stores/account';
import EmailSignIn from './EmailSignIn.vue';
import SettingsWallet from './SettingsWallet.vue';

const account = useAccountStore();
const { status, busy, lastError } = account;

onMounted(() => void account.refresh());
</script>

<template>
  <section class="account">
    <div v-if="status.signedIn" class="identity">
      <div class="identity-email">
        <span>{{ t('accountEmail') }}</span>
        <strong>{{ status.email }}</strong>
      </div>
      <button :disabled="busy" @click="account.logout()">
        {{ t('accountLogout') }}
      </button>
    </div>
    <EmailSignIn v-else />

    <p v-if="status.signedIn && lastError" class="account-error" role="alert">
      {{ lastError }}
    </p>

    <SettingsWallet />
  </section>
</template>

<style scoped>
.identity {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--zz-space-3);
}

.identity-email {
  display: grid;
  gap: var(--zz-space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.identity-email span {
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-sm);
}

.identity-email strong {
  font-weight: 500;
}

.identity button {
  flex: 0 0 auto;
  min-height: 32px;
  padding: 0 var(--zz-space-3);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
}

.identity button:hover:enabled {
  background: var(--zz-bg-hover);
}

.account-error {
  color: var(--zz-danger);
}
</style>
