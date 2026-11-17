<!--
  ProGate（PLT-03）：包住需要 Pro 的功能，非 Pro 时显示升级引导。

  用法：
  ```vue
  <ProGate feature="导出 Word" @upgrade="openSettings('account')">
    <ExportButton />
  </ProGate>
  ```

  取舍：**不在这里判定 `can()`**。组件只读 store 里的 `isPro`——
  真正的额度判定在主进程（`@zznote/platform`），界面读到的只是一个布尔。
  这样「界面允许但主进程拒绝」的不一致不会出现。
-->
<script setup lang="ts">
import { useAccountStore } from '../stores/account';
import { t } from '../i18n/zh-CN';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{
  /** 功能名（展示在引导文案里）。 */
  feature: string;
  /** 是否内联展示（内联时不占满宽度，适合放进列表）。 */
  inline?: boolean;
}>();

const emit = defineEmits<{ upgrade: [] }>();

const account = useAccountStore();
</script>

<template>
  <slot v-if="account.isPro.value" />

  <div v-else class="pro-gate" :class="{ inline: props.inline }">
    <ZzIcon name="sparkles" :size="18" />
    <div class="text">
      <p class="title">{{ t('proGateTitle', { feature: props.feature }) }}</p>
      <p class="hint">{{ t('proGateHint') }}</p>
    </div>
    <button class="upgrade" @click="emit('upgrade')">
      {{ t('proGateUpgrade') }}
    </button>
  </div>
</template>

<style scoped>
.pro-gate {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px;
  border: 1px dashed var(--zz-border);
  border-radius: 8px;
  color: var(--zz-text-secondary);
  text-align: center;
}

.pro-gate.inline {
  flex-direction: row;
  padding: 10px 12px;
  text-align: left;
}

.text {
  flex: 1;
}

.title {
  margin: 0;
  font-size: 13px;
  color: var(--zz-text);
}

.hint {
  margin: 4px 0 0;
  font-size: 12px;
  opacity: 0.8;
}

.upgrade {
  padding: 6px 14px;
  border: none;
  border-radius: 6px;
  background: var(--zz-accent);
  color: #fff;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.upgrade:hover {
  opacity: 0.9;
}
</style>
