<script setup lang="ts">
import type { AgentDataProvider, IpcOutput } from '@zznote/shared';
import { onMounted, reactive } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';

function provider(id: AgentDataProvider, label: string, field: string) {
  return reactive({
    id,
    label,
    field,
    status: null as IpcOutput<'ai.agentWebStatus'> | null,
    key: '',
    busy: false,
    error: '',
  });
}

const providers = [
  provider('brave', t('agentSearchProvider'), 'agent-search-key'),
  provider('weather', t('agentWeatherProvider'), 'agent-weather-key'),
  provider('stocks', t('agentStocksProvider'), 'agent-stocks-key'),
];

onMounted(() => {
  void Promise.all(
    providers.map(async (source) => {
      try {
        source.status = await unwrap(window.zz.ai.agentWebStatus({ provider: source.id }));
      } catch (cause) {
        source.error = errorText(cause);
      }
    }),
  );
});

async function save(source: (typeof providers)[number], value: string): Promise<void> {
  if (source.busy) return;
  source.busy = true;
  source.error = '';
  try {
    source.status = await unwrap(window.zz.ai.saveAgentWebKey({ provider: source.id, key: value }));
    source.key = '';
  } catch (cause) {
    source.error = errorText(cause);
  } finally {
    source.busy = false;
  }
}
</script>

<template>
  <section class="agent-search-settings">
    <h3>{{ t('agentSearchSettings') }}</h3>
    <div v-for="source in providers" :key="source.id" class="provider">
      <div class="provider-head">
        <label :for="source.field">{{ source.label }}</label>
        <span v-if="source.status" role="status">
          {{ t(source.status.configured ? 'agentSearchEnabled' : 'agentSearchDisabled') }}
        </span>
      </div>
      <p v-if="source.status?.managed">{{ t('agentSearchManaged') }}</p>
      <form v-else-if="source.status?.secure" @submit.prevent="save(source, source.key.trim())">
        <div class="controls">
          <input
            :id="source.field"
            v-model="source.key"
            type="password"
            autocomplete="new-password"
            maxlength="4096"
            :placeholder="t('agentSearchKey')"
            :disabled="source.busy"
          />
          <button type="submit" :disabled="source.busy || !source.key.trim()">
            {{ t('editorSave') }}
          </button>
          <button
            v-if="source.status.configured"
            type="button"
            :disabled="source.busy"
            @click="save(source, '')"
          >
            {{ t('agentSearchRemove') }}
          </button>
        </div>
      </form>
      <template v-else-if="source.status">
        <p>{{ t('agentSearchStorage') }}</p>
        <button
          v-if="source.status.configured"
          type="button"
          :disabled="source.busy"
          @click="save(source, '')"
        >
          {{ t('agentSearchRemove') }}
        </button>
      </template>
      <p v-if="source.error" class="error" role="alert">{{ source.error }}</p>
    </div>
  </section>
</template>

<style scoped>
.agent-search-settings {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--zz-border-subtle);
  font-size: var(--zz-font-sm);
}
h3 {
  margin: 0 0 6px;
  font-size: var(--zz-font-md);
}
.provider {
  margin-top: 12px;
}
.provider-head {
  display: flex;
  justify-content: space-between;
  gap: 10px;
}
.provider-head span {
  color: var(--zz-text-secondary);
}
p {
  margin: 0 0 8px;
  color: var(--zz-text-secondary);
}
.error {
  color: var(--zz-danger);
}
.controls {
  display: flex;
  gap: 6px;
  margin: 4px 0 8px;
}
input,
button {
  padding: 5px 8px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-surface);
  color: var(--zz-text-primary);
}
input {
  flex: 1;
  min-width: 0;
}
</style>
