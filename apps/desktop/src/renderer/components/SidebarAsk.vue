<!--
  侧栏顶部的「问笔记」入口（AI-10）。

  之前问笔记只能靠 Cmd+J 打开，界面上没有任何可见入口：用户跑起来看一圈，
  得出「没有 AI 问答」的结论是自然的。这里常驻一个输入框，回车即提问。

  这个组件**只收集问题**，不碰检索与 AI：回车后把问题交给外壳，由外壳打开
  问答侧栏并在新会话里提交。

  是否配了 AI 影响面板的措辞（「问笔记」还是「在笔记里查找」），不影响入口：
  没配 Key 时检索照样可用，入口不该因此消失（AI-08 的原则）。
-->
<script setup lang="ts">
import { computed, ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { useVaultStore } from '../stores/vault';
import ZzIcon from './ZzIcon.vue';

const emit = defineEmits<{ ask: [question: string] }>();

const text = ref('');
const vault = useVaultStore();

/** 快捷键提示按平台显示：macOS 是 ⌘J，其余是 Ctrl+J。 */
const shortcut = computed(() =>
  document.documentElement.dataset.platform === 'darwin' ? '⌘J' : 'Ctrl+J',
);

function submit(): void {
  const question = text.value.trim();
  if (vault.loading || question === '') return;
  emit('ask', question);
  // 提交后清空：问题已经交给面板，输入框留着旧问题会让人以为还没发出去。
  text.value = '';
}
</script>

<template>
  <form class="sidebar-ask" @submit.prevent="submit">
    <ZzIcon name="sparkles" :size="13" class="icon" />
    <input
      v-model="text"
      class="input"
      :placeholder="t('askSidebarPlaceholder')"
      :title="t('askSidebarTitle', { shortcut })"
      :disabled="vault.loading"
      maxlength="2000"
      enterkeyhint="send"
    />
    <kbd class="hint">{{ shortcut }}</kbd>
  </form>
</template>

<style scoped>
.sidebar-ask {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: var(--zz-space-1) var(--zz-space-2) var(--zz-space-2);
  padding: 0 var(--zz-space-2);
  height: 30px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-surface);
}

.sidebar-ask:focus-within {
  border-color: var(--zz-accent, var(--zz-border-strong));
}

.icon {
  flex: 0 0 auto;
  color: var(--zz-text-tertiary);
}

.input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--zz-text-primary);
  font-family: inherit;
  font-size: var(--zz-font-sm);
  outline: none;
}

.input::placeholder {
  color: var(--zz-text-tertiary);
}

.hint {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-hover);
  color: var(--zz-text-tertiary);
  font-family: inherit;
  font-size: var(--zz-font-xs);
}

/* 输入框获得焦点后快捷键提示没有意义，收起给输入留出空间。 */
.sidebar-ask:focus-within .hint {
  display: none;
}
</style>
