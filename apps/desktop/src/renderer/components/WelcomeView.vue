<!--
  欢迎/引导页（UI-01）。

  信息架构参考旧版 WelcomeView（手册 13 复用映射 UI-01 行）：最近打开 + 新建入口 + 引导，
  但去掉云笔记、登录、激活码等已经废弃的部分。
-->
<script setup lang="ts">
import { t } from '../i18n/zh-CN';
import ZzIcon from './ZzIcon.vue';

const emit = defineEmits<{ openVault: []; createNote: [] }>();

const tips = [t('welcomeTip1'), t('welcomeTip2'), t('welcomeTip3')];
</script>

<template>
  <div class="welcome">
    <div class="brand">
      <div class="logo">
        <ZzIcon name="note" :size="26" />
      </div>
      <h1>{{ t('welcomeTitle') }}</h1>
      <p class="subtitle">
        {{ t('welcomeHint') }}
      </p>
    </div>

    <div class="actions">
      <button class="primary" @click="emit('openVault')">
        <ZzIcon name="folder-open" :size="15" />
        {{ t('welcomeOpenVault') }}
      </button>
      <button class="secondary" :disabled="true" @click="emit('createNote')">
        <ZzIcon name="plus" :size="15" />
        {{ t('welcomeCreateNote') }}
      </button>
    </div>

    <div class="tips">
      <p class="tips-title">
        {{ t('welcomeTips') }}
      </p>
      <ul>
        <li v-for="tip in tips" :key="tip">
          {{ tip }}
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
/* 内容整体略高于视觉中心，符合阅读视线 */
.welcome {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--zz-space-8) var(--zz-space-6) 15vh;
  gap: var(--zz-space-6);
  overflow-y: auto;
}

.brand {
  text-align: center;
}

.logo {
  width: 52px;
  height: 52px;
  margin: 0 auto var(--zz-space-3);
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-lg);
  background: var(--zz-bg-surface);
  border: 1px solid var(--zz-border-subtle);
  box-shadow: var(--zz-shadow-sm);
  color: var(--zz-brand);
}

h1 {
  margin: 0 0 var(--zz-space-1);
  font-size: var(--zz-font-2xl);
  font-weight: 600;
  letter-spacing: -0.01em;
}

.subtitle {
  margin: 0;
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-lg);
}

.actions {
  display: flex;
  gap: var(--zz-space-2);
}

.primary,
.secondary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 var(--zz-space-4);
  border-radius: var(--zz-radius-md);
  font-size: var(--zz-font-md);
  font-weight: 500;
}

.primary {
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
}

.primary:hover {
  background: var(--zz-brand-hover);
}

.secondary {
  border: 1px solid var(--zz-border-default);
  color: var(--zz-text-secondary);
}

.secondary:hover:not(:disabled) {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.tips {
  max-width: 420px;
  width: 100%;
  padding: var(--zz-space-3) var(--zz-space-4);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-surface);
  border: 1px solid var(--zz-border-subtle);
}

.tips-title {
  margin: 0 0 var(--zz-space-2);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-tertiary);
}

ul {
  margin: 0;
  padding-left: 18px;
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-sm);
  line-height: 1.9;
}
</style>
