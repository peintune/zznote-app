<!--
  AI 服务编辑表单（AI-09）。

  从 `SettingsAi.vue` 抽出（那个文件加上表单会超 300 行上限），
  另外这样也把「密钥草稿」的生命周期关在一个组件里：
  - 挂载时从空开始（**从不**填入已保存的密钥，服务端也不返回）；
  - 保存成功后立刻清空；
  - 组件卸载即丢弃。

  密钥在 renderer 内存里的存活时间因此被压到最短。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import type { ProviderDraftData } from '../lib/ai-providers';

export type ProviderDraft = ProviderDraftData;

const props = defineProps<{
  /** 初始值（编辑已有服务时传入，新建时由父组件给默认值）。 */
  initial: ProviderDraft;
  /** 是否已有存过的密钥（决定密钥框的占位文案）。 */
  hasExistingKey: boolean;
  /** 系统安全存储是否可用；不可用时才显示「仅本次运行」。 */
  secure: boolean;
  saving: boolean;
}>();

const emit = defineEmits<{
  save: [{ provider: ProviderDraft; key: string; sessionOnly: boolean }];
  cancel: [];
}>();

const form = ref<ProviderDraft>({ ...props.initial });
/** 密钥草稿：只在"填写 → 保存"之间存活。 */
const key = ref('');
const sessionOnly = ref(!props.secure);
/** 判定服务：没有「流式」概念，地址提示也不同。 */
const isJudge = computed(() => form.value.kind === 'systemone');

// 父组件换了编辑对象（从 A 点到 B）时要重置。
watch(
  () => props.initial,
  (next) => {
    form.value = { ...next };
    key.value = '';
  },
);

function submit(): void {
  emit('save', { provider: { ...form.value }, key: key.value, sessionOnly: sessionOnly.value });
  // 发出去之后立刻清空：它已经不该留在内存里了。
  key.value = '';
}
</script>

<template>
  <div class="form">
    <div class="field">
      <label>{{ t('aiKindLabel') }}</label>
      <input :value="t(`aiKind_${form.kind}`)" disabled />
      <span class="hint">{{ isJudge ? t('aiKindJudgeHint') : t('aiKindFixed') }}</span>
    </div>

    <div class="field">
      <label>{{ t('aiLabel') }}</label>
      <input v-model="form.label" :placeholder="t('aiLabelHint')" maxlength="80" />
    </div>

    <div class="field">
      <label>{{ t('aiEndpoint') }}</label>
      <input
        v-model="form.endpoint"
        :placeholder="isJudge ? 'https://your-gateway.example.com/v1' : 'https://api.deepseek.com'"
      />
      <span class="hint">{{ isJudge ? t('aiEndpointJudgeHint') : t('aiEndpointHint') }}</span>
    </div>

    <div class="field">
      <label>{{ t('aiModel') }}</label>
      <input
        v-model="form.model"
        :placeholder="isJudge ? 'jev-1.14' : 'deepseek-chat'"
        maxlength="200"
      />
    </div>

    <div class="field">
      <label>{{ t('aiKey') }}</label>
      <input
        v-model="key"
        type="password"
        autocomplete="off"
        :placeholder="hasExistingKey ? t('aiKeyKeep') : t('aiKeyHint')"
      />
      <span class="hint">{{ t('aiKeyNeverShown') }}</span>
    </div>

    <label v-if="!secure" class="check">
      <input v-model="sessionOnly" type="checkbox" />
      {{ t('aiSessionOnly') }}
    </label>

    <div class="field">
      <label>{{ t('aiTimeout') }}</label>
      <input v-model.number="form.timeout" type="number" min="30" max="600" />
    </div>

    <div class="form-actions">
      <button class="ghost" @click="emit('cancel')">{{ t('aiCancel') }}</button>
      <button class="primary" :disabled="saving" @click="submit">
        {{ saving ? t('aiSaving') : t('aiSave') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: var(--zz-space-3);
  padding: var(--zz-space-4);
  border: 1px solid var(--zz-border-subtle);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-surface);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field label {
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.field input {
  height: 30px;
  padding: 0 var(--zz-space-2);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-md);
  color: var(--zz-text-primary);
  background: var(--zz-bg-surface);
}

.field input:focus {
  border-color: var(--zz-brand);
  outline: none;
}

.hint {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  line-height: 1.6;
}

.check {
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--zz-space-2);
  margin-top: var(--zz-space-1);
}

.form-actions button {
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

.primary:disabled {
  opacity: 0.5;
}
</style>
