<!--
  反馈（REL-04 / Beta 期基础设施）。

  内测的核心是「用户能告诉你哪里不对」。没有入口时多数人不会去官网找邮箱。

  `requestId` 在**组件挂载时**生成一次：提交失败重试时复用，服务端按它去重。
  每次重试都换新 id 会让用户点三次产生三条一样的反馈。
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { t } from '../i18n/zh-CN';

type Kind = 'bug' | 'feature' | 'praise' | 'other';

const kinds: { key: Kind; label: string }[] = [
  { key: 'bug', label: t('feedbackBug') },
  { key: 'feature', label: t('feedbackFeature') },
  { key: 'praise', label: t('feedbackPraise') },
  { key: 'other', label: t('feedbackOther') },
];

const kind = ref<Kind>('bug');
const content = ref('');
const email = ref('');
const includeDiagnostics = ref(true);
const busy = ref(false);
const message = ref('');
const sent = ref(false);

/** 幂等键：挂载时生成一次，重试复用。 */
let requestId = '';

onMounted(() => {
  requestId = crypto.randomUUID();
});

async function submit(): Promise<void> {
  if (busy.value || content.value.trim() === '') return;
  busy.value = true;
  message.value = '';
  sent.value = false;
  try {
    const result = await window.zz.feedback.submit({
      type: kind.value,
      content: content.value,
      requestId,
      ...(email.value.trim() !== '' ? { email: email.value.trim() } : {}),
      includeDiagnostics: includeDiagnostics.value,
    });
    if (result.ok && result.data.ok) {
      sent.value = true;
      content.value = '';
      // 提交成功后换新 id：下一个问题是另一条反馈。
      requestId = crypto.randomUUID();
      message.value = t('feedbackSent');
    } else {
      message.value = result.ok ? result.data.error : result.error.message;
    }
  } catch {
    message.value = t('platformFeedbackNetwork');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="feedback">
    <div class="kinds">
      <button
        v-for="item in kinds"
        :key="item.key"
        class="kind"
        :class="{ active: kind === item.key }"
        @click="kind = item.key"
      >
        {{ item.label }}
      </button>
    </div>

    <label for="feedback-content">{{ t('platformFeedbackContent') }}</label>
    <textarea
      id="feedback-content"
      :aria-label="t('platformFeedbackContent')"
      v-model="content"
      class="content resize-none"
      rows="4"
      :placeholder="t('feedbackPlaceholder')"
      :disabled="busy"
    />

    <div class="row">
      <input
        v-model="email"
        class="email"
        type="email"
        :placeholder="t('feedbackEmailPlaceholder')"
        :disabled="busy"
      />
      <label class="check">
        <input v-model="includeDiagnostics" type="checkbox" :disabled="busy" />
        {{ t('feedbackIncludeDiagnostics') }}
      </label>
      <button class="primary" :disabled="busy || content.trim() === ''" @click="submit">
        {{ busy ? t('feedbackSending') : t('feedbackSubmit') }}
      </button>
    </div>

    <p v-if="message" role="status" class="message" :class="{ ok: sent }">{{ message }}</p>
  </div>
</template>

<style scoped>
.feedback {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kinds {
  display: flex;
  gap: 6px;
}

.kind {
  padding: 3px 10px;
  border: 1px solid var(--zz-border-default);
  border-radius: 12px;
  background: none;
  color: var(--zz-text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.kind.active {
  border-color: var(--zz-brand);
  color: var(--zz-brand);
}

.content {
  box-sizing: border-box;
  width: 100%;
  min-height: 148px;
  padding: 12px;
  border: 1px solid var(--zz-border-default);
  border-radius: 6px;
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  font: inherit;
  font-size: 13px;
  resize: vertical;
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.email {
  flex: 1;
  min-width: 160px;
  padding: 5px 8px;
  border: 1px solid var(--zz-border-default);
  border-radius: 6px;
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
  font-size: 12px;
}

.check {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--zz-text-secondary);
  font-size: 12px;
}

.message {
  margin: 0;
  color: var(--zz-danger);
  font-size: 12px;
}

.message.ok {
  color: var(--zz-success, var(--zz-brand));
}
label {
  color: var(--zz-text-secondary);
  font-size: 12px;
}
.primary {
  padding: 8px 14px;
  border: 1px solid var(--zz-brand);
  border-radius: 6px;
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
textarea:focus-visible,
input:focus-visible,
button:focus-visible {
  outline: 2px solid var(--zz-brand);
  outline-offset: 2px;
}
</style>
