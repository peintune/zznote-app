<!--
  设置页的账号区（PLT-03）。

  流程：输入邮箱 → 发验证码 → 输入 6 位码 → 登录 → 自动尝试恢复 Pro。

  取舍：**没有密码**。邮箱 6 位码登录免去了「记住密码」与「找回密码」两套流程，
  对买断制工具足够（手册 10 的要求）。
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import SettingsWallet from './SettingsWallet.vue';

import { t } from '../i18n/zh-CN';
import { useAccountStore } from '../stores/account';

const account = useAccountStore();

const email = ref('');
const code = ref('');
const codeSent = ref(false);
// 旧激活码兑换（PLT-04）。
const legacyCode = ref('');
const legacyMessage = ref('');

/** 购买用的 SKU（与 PLT-01 在平台侧配置的一致）。 */
const PRO_SKU = 'pro-lifetime';

const status = computed(() => account.status.value);

onMounted(() => {
  void account.refresh();
});

async function sendCode(): Promise<void> {
  if (await account.requestCode(email.value)) codeSent.value = true;
}

/** 旧版激活码兑换：无需登录（机器绑定）。 */
async function redeemLegacy(): Promise<void> {
  legacyMessage.value = '';
  const result = await window.zz.account.redeemLegacy({ code: legacyCode.value });
  if (result.ok) {
    legacyCode.value = '';
    legacyMessage.value = result.data.reused
      ? '这台设备已兑换过，已恢复 Pro。'
      : result.data.pro
        ? '兑换成功，已升级 Pro。'
        : result.data.error;
    await account.refresh();
  } else {
    legacyMessage.value = result.error.message;
  }
}

async function login(): Promise<void> {
  if (await account.login(email.value, code.value)) {
    code.value = '';
    codeSent.value = false;
  }
}

/** 授权失效的说明（`problem` 是技术原因，要翻成人话）。 */
const problemText = computed(() => {
  switch (status.value.problem) {
    case 'machine':
      return '这份授权属于另一台设备。换机后请点「恢复购买」。';
    case 'signature':
    case 'malformed':
      return '本地授权已损坏，请重新登录后恢复购买。';
    case 'environment':
      return '这份授权不属于当前版本渠道。';
    case 'version':
      return '授权版本过旧，请更新应用后恢复购买。';
    case null:
      return '';
    default:
      return '授权无效，请重新恢复购买。';
  }
});
</script>

<template>
  <section class="account">
    <h3>{{ t('settingsAccount') }}</h3>

    <p v-if="!status.available" class="notice">
      {{ t('accountUnavailable') }}
    </p>

    <!-- 已登录 -->
    <template v-if="status.signedIn">
      <div class="row">
        <span class="label">{{ t('accountEmail') }}</span>
        <span class="value">{{ status.email }}</span>
      </div>

      <div class="row">
        <span class="label">状态</span>
        <span class="badge" :class="{ pro: status.pro }">
          {{ status.pro ? t('accountPro') : t('accountFree') }}
        </span>
      </div>

      <p v-if="problemText" class="notice">
        {{ problemText }}
      </p>

      <p v-if="status.error" class="notice">
        {{ status.error }}
      </p>

      <div class="actions">
        <button
          v-if="!status.pro"
          class="primary"
          :disabled="account.busy.value"
          @click="account.purchase(PRO_SKU)"
        >
          {{ t('accountBuy') }}
        </button>
        <button class="secondary" :disabled="account.busy.value" @click="account.restore()">
          {{ t('accountRestore') }}
        </button>
        <button class="secondary" :disabled="account.busy.value" @click="account.logout()">
          {{ t('accountLogout') }}
        </button>
      </div>
      <p class="hint">{{ t('accountRestoreHint') }}</p>
    </template>

    <!-- 未登录 -->
    <template v-else>
      <div class="row">
        <label class="label" for="account-email">{{ t('accountEmail') }}</label>
        <input
          id="account-email"
          v-model="email"
          type="email"
          autocomplete="email"
          placeholder="you@example.com"
        />
        <button class="secondary" :disabled="account.busy.value || email === ''" @click="sendCode">
          {{ t('accountSendCode') }}
        </button>
      </div>

      <div v-if="codeSent" class="row">
        <label class="label" for="account-code">{{ t('accountCode') }}</label>
        <input
          id="account-code"
          v-model="code"
          inputmode="numeric"
          maxlength="6"
          placeholder="6 位数字"
        />
        <button class="primary" :disabled="account.busy.value || code.length !== 6" @click="login">
          {{ t('accountLogin') }}
        </button>
      </div>

      <p v-if="codeSent" class="hint">
        {{ t('accountCodeSent') }}
      </p>
    </template>

    <p v-if="account.lastError.value" class="error">
      {{ account.lastError.value }}
    </p>

    <SettingsWallet />

    <!-- 旧版激活码兑换（PLT-04）：机器绑定，登录与否都能用。 -->
    <div class="legacy">
      <div class="row">
        <label class="label" for="legacy-code">我是老用户：兑换旧激活码</label>
      </div>
      <div class="row">
        <input
          id="legacy-code"
          v-model="legacyCode"
          type="text"
          placeholder="旧版激活码"
          @keyup.enter="redeemLegacy"
        />
        <button class="secondary" :disabled="legacyCode === ''" @click="redeemLegacy">兑换</button>
      </div>
      <p v-if="legacyMessage" class="notice">{{ legacyMessage }}</p>
    </div>
  </section>
</template>

<style scoped>
.account h3 {
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--zz-text);
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.label {
  width: 64px;
  font-size: 12px;
  color: var(--zz-text-secondary);
  flex-shrink: 0;
}

.value {
  font-size: 12px;
  color: var(--zz-text);
}

input {
  flex: 1;
  padding: 6px 10px;
  border: 1px solid var(--zz-border);
  border-radius: 6px;
  background: var(--zz-bg);
  color: var(--zz-text);
  font-size: 12px;
}

input:focus {
  outline: none;
  border-color: var(--zz-accent);
}

.actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

button {
  padding: 6px 14px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

button:disabled {
  opacity: 0.5;
  cursor: default;
}

.primary {
  border: none;
  background: var(--zz-accent);
  color: #fff;
}

.secondary {
  border: 1px solid var(--zz-border);
  background: transparent;
  color: var(--zz-text);
}

.badge {
  padding: 2px 8px;
  border-radius: 10px;
  background: var(--zz-bg-secondary, rgba(120, 120, 120, 0.12));
  font-size: 11px;
  color: var(--zz-text-secondary);
}

.badge.pro {
  background: var(--zz-accent);
  color: #fff;
}

.notice {
  margin: 8px 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--zz-bg-secondary, rgba(120, 120, 120, 0.08));
  font-size: 12px;
  color: var(--zz-text-secondary);
  line-height: 1.5;
}

.hint {
  margin: 8px 0 0;
  font-size: 11px;
  color: var(--zz-text-secondary);
  opacity: 0.8;
}

.error {
  margin: 8px 0 0;
  font-size: 12px;
  color: #d9534f;
}
</style>
