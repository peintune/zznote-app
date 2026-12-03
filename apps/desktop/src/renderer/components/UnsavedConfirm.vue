<!--
  未保存改动确认框（UI-07）。

  用于两个会丢内容的动作：关闭标签、切换笔记。
  之前这两个动作都不检查 `dirty`，用户改完不保存点一下 ×，
  改动直接消失且没有任何提示——这是本次自审发现的最高危问题。

  三个选项而不是两个：
  - 保存：写盘后再继续；
  - 不保存：放弃改动，继续（`danger`，视觉上退到次要位置但保留）；
  - 取消：什么都不做。

  「不保存」不做成醒目的红按钮：它是**用户真实可能想要的**（比如只是试写了几行），
  做成刺眼的红色会诱导误点「保存」——而那会污染文件。
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';

import { t } from '../i18n/zh-CN';

const props = defineProps<{
  /** 标题，说明是关标签还是切笔记。 */
  title: string;
  /** 涉及的文件名（单个）。 */
  fileName: string;
  working: boolean;
}>();

const emit = defineEmits<{ save: []; discard: []; cancel: [] }>();

/** Esc 等于取消——最安全的默认动作。 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="backdrop" @mousedown.self="emit('cancel')">
    <div class="dialog" role="dialog" aria-modal="true" :aria-busy="working">
      <h2>{{ props.title }}</h2>
      <p class="body">
        <span class="name">{{ props.fileName }}</span>
        {{ t('unsavedBody') }}
      </p>

      <footer>
        <button class="ghost" :disabled="working" @click="emit('cancel')">
          {{ t('unsavedCancel') }}
        </button>
        <button class="ghost" :disabled="working" @click="emit('discard')">
          {{ t('unsavedDiscard') }}
        </button>
        <button class="primary" :disabled="working" @click="emit('save')">
          {{ t('unsavedSave') }}
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: grid;
  place-items: center;
  padding: 6vh 4vw;
  background: rgba(0, 0, 0, 0.32);
}

.dialog {
  width: min(420px, 92vw);
  padding: var(--zz-space-5);
  border-radius: var(--zz-radius-lg);
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  box-shadow: var(--zz-shadow-lg);
}

h2 {
  margin: 0 0 var(--zz-space-3);
  font-size: var(--zz-font-lg);
  font-weight: 600;
  color: var(--zz-text-primary);
}

.body {
  margin: 0 0 var(--zz-space-5);
  font-size: var(--zz-font-md);
  line-height: 1.7;
  color: var(--zz-text-secondary);
}

/* 文件名单独加粗：用户要能一眼确认自己关的是哪一篇 */
.name {
  color: var(--zz-text-primary);
  font-weight: 500;
}

footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--zz-space-2);
}

button {
  height: 30px;
  padding: 0 var(--zz-space-4);
  border-radius: var(--zz-radius-md);
  font-size: var(--zz-font-md);
}

.ghost {
  border: 1px solid var(--zz-border-default);
  color: var(--zz-text-secondary);
}

.ghost:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.primary {
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
}

.primary:hover {
  background: var(--zz-brand-hover);
}
</style>
