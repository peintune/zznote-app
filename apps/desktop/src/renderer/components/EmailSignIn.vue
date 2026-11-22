<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { t } from '../i18n/zh-CN';
import { useAccountStore } from '../stores/account';
const emit = defineEmits<{ signedIn: [] }>();
const account = useAccountStore();
const email = ref(''),
  code = ref(''),
  sent = ref(false),
  seconds = ref(0);
let timer: ReturnType<typeof setInterval> | undefined;
onBeforeUnmount(() => clearInterval(timer));
async function send() {
  if (seconds.value || account.busy.value) return;
  if (await account.requestCode(email.value)) {
    sent.value = true;
    seconds.value = 60;
    clearInterval(timer);
    timer = setInterval(() => {
      seconds.value = Math.max(0, seconds.value - 1);
      if (!seconds.value) clearInterval(timer);
    }, 1000);
  }
}
async function login() {
  if (!/^\d{6,10}$/.test(code.value) || account.busy.value) return;
  if (await account.login(email.value, code.value)) {
    code.value = '';
    emit('signedIn');
  }
}
</script>
<template>
  <form class="email-sign-in" novalidate @submit.prevent="sent ? login() : send()">
    <p class="intro">{{ t('creditsEmailHint') }}</p>
    <label for="account-email">{{ t('accountEmail') }}</label>
    <div class="entry">
      <input
        id="account-email"
        v-model="email"
        type="email"
        autocomplete="email"
        placeholder="you@example.com"
        :disabled="account.busy.value"
      /><button type="button" :disabled="account.busy.value || !email || seconds > 0" @click="send">
        {{ seconds ? t('creditsCodeCooldown', { seconds }) : t('accountSendCode') }}
      </button>
    </div>
    <template v-if="sent"
      ><label for="account-code">{{ t('accountCode') }}</label
      ><input
        id="account-code"
        v-model="code"
        inputmode="numeric"
        autocomplete="one-time-code"
        pattern="[0-9]{6,10}"
        maxlength="10"
        :placeholder="t('creditsCodePlaceholder')"
        :disabled="account.busy.value"
      />
      <p class="hint">{{ t('accountCodeSent') }}</p>
      <button
        class="primary"
        type="submit"
        :disabled="account.busy.value || !/^\d{6,10}$/.test(code)"
      >
        {{ t('creditsRegisterDone') }}
      </button></template
    >
    <p v-if="account.lastError.value" class="error" role="alert">{{ account.lastError.value }}</p>
  </form>
</template>
<style scoped>
.email-sign-in {
  font-size: 12px;
}
.intro,
.hint {
  color: var(--zz-text-secondary);
  font-size: 12px;
  line-height: 1.8;
  margin: 0 0 16px;
}
label {
  display: block;
  margin: 14px 0 8px;
  color: var(--zz-text-secondary);
}
.entry {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
input {
  min-width: 0;
  box-sizing: border-box;
  width: 100%;
  flex: 1 1 160px;
  border: 1px solid var(--zz-border-default);
  border-radius: 7px;
  background: var(--zz-bg-surface);
  padding: 10px;
  color: var(--zz-text-primary);
  font: inherit;
}
button {
  border: 1px solid var(--zz-border-default);
  border-radius: 7px;
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  padding: 9px 13px;
  cursor: pointer;
  font: inherit;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.primary {
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
  border-color: var(--zz-brand);
  width: 100%;
}
input:focus-visible,
button:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
.error {
  color: var(--zz-danger);
  line-height: 1.8;
}
.hint {
  margin-top: 8px;
}
</style>
