<script setup lang="ts">
import { ref } from 'vue';
import { t } from '../i18n/zh-CN';
import type { ScopeKind } from '../lib/ask-scope';
import AskScopeBar from './AskScopeBar.vue';
const question = defineModel<string>('question', { required: true });
const scope = defineModel<ScopeKind>('scope', { required: true });
const includeCode = defineModel<boolean>('includeCode', { required: true });
const props = defineProps<{
  activePath: string | null;
  busy: boolean;
  asking: boolean;
  cancelling: boolean;
  configured: boolean;
  hasVault: boolean;
}>();
const emit = defineEmits<{ submit: []; stop: [] }>();
const input = ref<HTMLTextAreaElement | null>(null);
const composing = ref(false);
function submit(): void {
  if (!composing.value && !props.busy && props.hasVault && question.value.trim()) emit('submit');
}
function keydown(event: KeyboardEvent): void {
  if (
    event.key !== 'Enter' ||
    event.shiftKey ||
    event.isComposing ||
    composing.value ||
    event.keyCode === 229
  )
    return;
  event.preventDefault();
  submit();
}
defineExpose({ focus: () => input.value?.focus() });
</script>
<template>
  <footer class="ask-composer">
    <form class="search" novalidate @submit.prevent="submit">
      <textarea
        ref="input"
        v-model="question"
        rows="2"
        :aria-label="configured ? t('askTitle') : t('askTitleSearchOnly')"
        :placeholder="configured ? t('workspaceComposer') : t('convSearchPlaceholder')"
        :disabled="busy || !hasVault"
        class="resize-none"
        maxlength="2000"
        @keydown="keydown"
        @compositionstart="composing = true"
        @compositionend="composing = false"
      />
      <div class="composer-actions">
        <AskScopeBar
          v-model:scope="scope"
          v-model:include-code="includeCode"
          :active-path="activePath"
          :disabled="busy || !hasVault"
        />
        <button
          v-if="asking"
          type="button"
          class="stop"
          :disabled="cancelling"
          @click="emit('stop')"
        >
          <span class="stop-square" aria-hidden="true" />{{ t('askStop') }}
        </button>
        <button v-else type="submit" :disabled="busy || !hasVault || !question.trim()">
          {{ configured ? t('askSubmit') : t('convSearchSubmit') }}
        </button>
      </div>
    </form>

    <p class="composer-hint">{{ t('workspaceComposerHint') }}</p>
  </footer>
</template>
<style scoped>
.ask-composer {
  padding: 10px 12px 8px;
  background: var(--zz-bg-surface);
  border-top: 1px solid var(--zz-border-subtle);
}
.search {
  padding: 10px;
  border: 1px solid var(--zz-border-default);
  border-radius: 10px;
  background: var(--zz-bg-surface);
}
.search:focus-within {
  border-color: var(--zz-brand);
}
textarea {
  display: block;
  width: 100%;
  min-height: 48px;
  max-height: 140px;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  color: var(--zz-text-primary);
  font: inherit;
  line-height: 1.65;
}
textarea::placeholder {
  color: var(--zz-text-tertiary);
}
textarea:focus-visible {
  outline: none;
}
.composer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}
.composer-context {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--zz-text-tertiary);
  font-size: 10px;
}
.search button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: 0 0 auto;
  min-width: 54px;
  height: 28px;
  padding: 0 10px;
  border-radius: var(--zz-radius-md);
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
  font-size: var(--zz-font-sm);
}
.search button:hover:enabled {
  background: var(--zz-brand-hover);
}
.stop-square {
  width: 7px;
  height: 7px;
  border-radius: 1px;
  background: currentColor;
}
.composer-hint {
  margin: 3px 0 0;
  color: var(--zz-text-tertiary);
  text-align: center;
  font-size: 10px;
}
</style>
