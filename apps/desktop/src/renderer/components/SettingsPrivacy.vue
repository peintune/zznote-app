<!--
  设置页的隐私区（PLT-05 的界面部分）。

  取舍：开关**默认关闭**，且文案要说清「不记录什么」而不只是「记录什么」——
  用户对遥测的顾虑几乎都在「会不会把我的内容传出去」上。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';

const enabled = ref(false);
const queued = ref(0);
const saving = ref(false);

async function load(): Promise<void> {
  const result = await window.zz.telemetry.status({}).catch(() => null);
  if (result?.ok) {
    enabled.value = result.data.enabled;
    queued.value = result.data.queued;
  }
}

async function toggle(): Promise<void> {
  saving.value = true;
  try {
    const result = await window.zz.telemetry.setEnabled({ enabled: enabled.value });
    if (result.ok) {
      enabled.value = result.data.enabled;
      queued.value = result.data.queued;
    }
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="privacy">
    <h2>{{ t('settingsUsageData') }}</h2>

    <label class="toggle">
      <input v-model="enabled" type="checkbox" :disabled="saving" @change="toggle" />
      <span>{{ t('telemetryEnabled') }}</span>
    </label>

    <p class="hint">
      {{ t('telemetryHint') }}
    </p>

    <p class="hint">{{ t('convPrivacy') }}</p>

    <p v-if="enabled && queued > 0" class="queued">
      {{ t('telemetryQueued', { count: queued }) }}
    </p>
  </section>
</template>

<style scoped>
.privacy h2 {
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
.queued {
  max-width: 64ch;
  margin: 8px 0 0;
  color: var(--zz-text-secondary);
}
</style>
