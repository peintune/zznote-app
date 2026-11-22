<!--
  快速记录的设置（ED-08）：全局快捷键开关。

  默认开启（手册 04）。因为它是**占用整台电脑**的快捷键，所以：
  - 必须能关；
  - 被别的软件占用时要明说，而不是显示「已开启」让用户按了没反应还找不到原因。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';

const enabled = ref(true);
const registered = ref(false);
const saving = ref(false);

async function load(): Promise<void> {
  const result = await window.zz.capture.getPrefs({}).catch(() => null);
  if (result?.ok) {
    enabled.value = result.data.globalShortcut;
    registered.value = result.data.registered;
  }
}

async function toggle(): Promise<void> {
  saving.value = true;
  try {
    const result = await window.zz.capture.setPrefs({ globalShortcut: enabled.value });
    if (result.ok) {
      enabled.value = result.data.globalShortcut;
      registered.value = result.data.registered;
    } else {
      await load();
    }
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="capture-setting">
    <h2>{{ t('captureSettingTitle') }}</h2>
    <label class="toggle">
      <input v-model="enabled" type="checkbox" :disabled="saving" @change="toggle" />
      <span>{{ t('captureSettingShortcut') }}</span>
    </label>
    <p class="hint">{{ t('captureSettingHint') }}</p>
    <p v-if="enabled && !registered" class="warn" role="alert">{{ t('captureSettingTaken') }}</p>
  </section>
</template>

<style scoped>
.capture-setting {
  margin-top: 24px;
}

.capture-setting h2 {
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
</style>
