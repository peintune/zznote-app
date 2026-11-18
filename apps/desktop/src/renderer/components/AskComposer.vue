<script setup lang="ts">
import { ref } from 'vue';

import { t } from '../i18n/zh-CN';
import type { ScopeKind } from '../lib/ask-scope';
import AskScopeBar from './AskScopeBar.vue';

const question = defineModel<string>('question', { required: true });
const scope = defineModel<ScopeKind>('scope', { required: true });
const includeCode = defineModel<boolean>('includeCode', { required: true });

defineProps<{
  activePath: string | null;
  busy: boolean;
  asking: boolean;
  cancelling: boolean;
  configured: boolean;
  hasVault: boolean;
}>();
const emit = defineEmits<{ submit: []; stop: [] }>();
const input = ref<HTMLInputElement | null>(null);
defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <footer class="ask-composer">
    <form
      class="search"
      @submit.prevent="emit('submit')"
    >
      <input
        ref="input"
        v-model="question"
        :aria-label="configured ? t('askTitle') : t('askTitleSearchOnly')"
        :placeholder="configured ? t('askPlaceholder') : t('convSearchPlaceholder')"
        :disabled="busy || !hasVault"
        maxlength="2000"
        enterkeyhint="send"
      >
      <button
        v-if="asking"
        type="button"
        class="stop"
        :disabled="cancelling"
        @click="emit('stop')"
      >
        {{ t('askStop') }}
      </button>
      <button
        v-else
        type="submit"
        :disabled="busy || !hasVault || !question.trim()"
      >
        {{ configured ? t('askSubmit') : t('convSearchSubmit') }}
      </button>
    </form>
    <AskScopeBar
      v-model:scope="scope"
      v-model:include-code="includeCode"
      :active-path="activePath"
      :disabled="busy || !hasVault"
    />
  </footer>
</template>

<style scoped>
.ask-composer {
  background: var(--zz-bg-canvas);
  border-top: 1px solid var(--zz-border-subtle);
}

.search {
  display: flex;
  gap: var(--zz-space-2);
  padding: var(--zz-space-3);
}

.search input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 var(--zz-space-2);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  font: inherit;
  color: var(--zz-text-primary);
  background: var(--zz-bg-surface);
}

.search input:focus {
  border-color: var(--zz-brand);
  outline: none;
}

.search button {
  flex: 0 0 auto;
  height: 30px;
  padding: 0 var(--zz-space-3);
  border-radius: var(--zz-radius-md);
  background: var(--zz-brand);
  color: var(--zz-text-inverse);
}

.search button.stop {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
  border: 1px solid var(--zz-border-default);
}
</style>
