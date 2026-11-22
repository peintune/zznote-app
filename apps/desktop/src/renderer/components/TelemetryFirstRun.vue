<!--
  首次启动的数据去向说明与匿名统计选择（UI-10）。

  手册 10：「首次启动的引导页上给出开关和说明，由用户选择。」默认关闭，同意必须由用户做出。

  设计取舍：
  - **模态对话框**。第一版做成右下角的浮动卡片，实测会盖住空状态的标题，
    还让 4 个已有的端到端测试点不到按钮（`intercepts pointer events`）。
    首次启动只出现一次，要求回答一次是可以接受的代价，换来它不会挡住任何别的界面。
  - **必须选一个，没有「关闭」**：Esc 与点遮罩都不关闭。关掉不等于回答，若允许关闭，
    要么每次启动再弹一遍，要么悄悄替用户选了「不发送」，两个都不对。
  - **两个按钮权重相同**。「不发送」和「发送」并排、同样大小、同样样式；
    不用主色突出「发送」，也不把「不发送」藏成一个小链接。
  - **说清发什么、不发什么、在哪里改**，三件事都要有，缺一件用户就没法做知情选择。
  - 选择后**立即**落盘（经 `telemetry.setEnabled`）。回答失败（写不进磁盘）时不假装成功：
    对话框留着并显示原因，用户可以再点。
  - 没回答之前遥测一直是关闭的，所以这个对话框出现不代表任何数据在发送。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { shouldAskTelemetry, TELEMETRY_NOT_SENT, TELEMETRY_SENT } from '../lib/first-run';

const visible = ref(false);
const saving = ref(false);
const failed = ref(false);
const dialog = ref<HTMLDialogElement | null>(null);
let previous: HTMLElement | null = null;

const sent = computed(() => TELEMETRY_SENT.map((key) => t(key)));
const notSent = computed(() => TELEMETRY_NOT_SENT.map((key) => t(key)));

onMounted(async () => {
  const result = await window.zz.telemetry.status({}).catch(() => null);
  visible.value = shouldAskTelemetry(result?.ok ? result.data : null);
  if (!visible.value) return;
  previous = document.activeElement as HTMLElement | null;
  await nextTick();
  dialog.value?.showModal();
});

onBeforeUnmount(() => {
  dialog.value?.close();
  previous?.focus();
});

function close(): void {
  dialog.value?.close();
  visible.value = false;
  previous?.focus();
}

async function choose(enabled: boolean): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  failed.value = false;
  const result = await window.zz.telemetry.setEnabled({ enabled }).catch(() => null);
  saving.value = false;
  // 以主进程回报的为准：只有「已记录选择」才关闭对话框。
  if (result?.ok && result.data.decided) {
    close();
    return;
  }
  failed.value = true;
}
</script>

<template>
  <Teleport to="body">
    <dialog
      v-if="visible"
      ref="dialog"
      class="first-run"
      aria-labelledby="first-run-title"
      @cancel.prevent
    >
      <h2 id="first-run-title">{{ t('telemetryFirstTitle') }}</h2>
      <p class="lead">{{ t('telemetryFirstLead') }}</p>

      <p class="label">{{ t('telemetryFirstSentTitle') }}</p>
      <ul>
        <li v-for="line in sent" :key="line">{{ line }}</li>
      </ul>
      <p class="label">{{ t('telemetryFirstNotTitle') }}</p>
      <ul>
        <li v-for="line in notSent" :key="line">{{ line }}</li>
      </ul>

      <p class="where">
        {{ t('telemetryFirstWhere') }}
      </p>

      <p v-if="failed" class="error" role="alert">{{ t('telemetryFirstFailed') }}</p>

      <div class="choices">
        <button :disabled="saving" @click="choose(false)">{{ t('telemetryFirstNo') }}</button>
        <button :disabled="saving" @click="choose(true)">{{ t('telemetryFirstYes') }}</button>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped src="../styles/first-run.css"></style>
