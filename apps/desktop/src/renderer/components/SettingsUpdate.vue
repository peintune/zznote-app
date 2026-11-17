<!--
  设置页的更新区（REL-02）。

  状态来自主进程的更新服务（启动 30 秒后首次检查、之后每 6 小时）。
  「检查更新」按钮走手动通道（1 分钟冷却）。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';

interface UpdateStatus {
  available: boolean;
  version: string;
  notes: string;
  url: string;
  checkedAt: number;
  error: string;
}

const status = ref<UpdateStatus | null>(null);
const busy = ref(false);

/** 上次检查时间的人话描述。 */
function checkedText(): string {
  if (!status.value || status.value.checkedAt === 0) return t('updateNever');
  const minutes = Math.floor((Date.now() - status.value.checkedAt) / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  return `${Math.floor(minutes / 60)} 小时前`;
}

async function check(): Promise<void> {
  busy.value = true;
  try {
    const result = await window.zz.update.check({});
    if (result.ok) status.value = result.data;
  } finally {
    busy.value = false;
  }
}

/** 打开下载页（地址已在主进程校验过 https）。 */
async function download(): Promise<void> {
  const url = status.value?.url ?? '';
  if (url !== '') await window.zz.app.openExternal({ url });
}

onMounted(async () => {
  const result = await window.zz.update.status({});
  if (result.ok) status.value = result.data;
});
</script>

<template>
  <div class="update">
    <div class="row">
      <span class="label">{{ t('updateTitle') }}</span>
      <span class="value">
        <template v-if="status?.available">{{
          t('updateAvailable', { version: status.version })
        }}</template>
        <template v-else-if="status?.error">{{ t('updateFailed') }}</template>
        <template v-else>{{ t('updateLatest') }}</template>
      </span>
    </div>

    <div class="row">
      <span class="label">上次检查</span>
      <span class="value">{{ checkedText() }}</span>
    </div>

    <p v-if="status?.available && status.notes" class="notes">
      {{ status.notes }}
    </p>

    <div class="actions">
      <button v-if="status?.available && status.url" class="primary" @click="download">
        {{ t('updateDownload') }}
      </button>
      <button class="secondary" :disabled="busy" @click="check">
        {{ busy ? t('updateChecking') : t('updateCheck') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.update {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.label {
  min-width: 88px;
  color: var(--zz-text-secondary);
}

.notes {
  margin: 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--zz-bg-subtle);
  white-space: pre-wrap;
  font-size: 12px;
  line-height: 1.6;
}

.actions {
  display: flex;
  gap: 8px;
}
</style>
