<script setup lang="ts">
import type { LegacyAgentAction } from '@zznote/shared';
import { ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { dirName } from '../stores/files';
import { useTreeStore } from '../stores/tree';
import { useVaultStore } from '../stores/vault';

const props = defineProps<{
  action: LegacyAgentAction;
  messageId: number;
  actionIndex: number;
  applied: boolean;
  context?: { vaultId: string; conversationId: string } | undefined;
}>();
const vault = useVaultStore();
const tree = useTreeStore();
const working = ref(false);
const done = ref(false);
const error = ref('');

async function confirmAction(): Promise<void> {
  const context = props.context;
  if (
    !context ||
    working.value ||
    done.value ||
    props.applied ||
    vault.currentId !== context.vaultId
  )
    return;
  const action = props.action;
  const moves =
    action.kind === 'move'
      ? vault.tabs.filter(
          (tab) => tab.relPath === action.from || tab.relPath.startsWith(`${action.from}/`),
        )
      : [];
  if (moves.some((tab) => tab.dirty)) {
    error.value = t('agentSaveFirst');
    return;
  }
  working.value = true;
  error.value = '';
  try {
    const result = await unwrap(
      window.zz.ai.applyAgentAction({
        ...context,
        actionIndex: props.actionIndex,
        messageId: props.messageId,
      }),
    );
    done.value = true;
    if (vault.currentId !== context.vaultId || vault.loading) return;
    if (result.kind === 'move') {
      for (const { relPath } of moves) {
        vault.renameTab(relPath, result.to + relPath.slice(result.from.length));
      }
      await Promise.all([
        tree.load(dirName(result.from), true),
        tree.load(dirName(result.to), true),
      ]);
    } else {
      vault.openTab(result.path);
      await tree.load(dirName(result.path), true);
    }
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section class="agent-action">
    <h3>{{ t(action.kind === 'move' ? 'agentMove' : 'agentReport') }}</h3>
    <dl v-if="action.kind === 'move'">
      <dt>{{ t('agentFrom') }}</dt>
      <dd>{{ action.from }}</dd>
      <dt>{{ t('agentTo') }}</dt>
      <dd>{{ action.to }}</dd>
    </dl>
    <template v-else>
      <p>{{ action.path }}</p>
      <details>
        <summary>{{ t('agentReportPreview') }}</summary>
        <pre>{{ action.content }}</pre>
      </details>
    </template>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="done || applied" role="status">{{ t('agentApplied') }}</p>
    <button v-else-if="context" type="button" :disabled="working" @click="confirmAction">
      {{ t(working ? 'agentApplying' : 'agentApply') }}
    </button>
  </section>
</template>

<style scoped>
.agent-action {
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  font-size: var(--zz-font-sm);
}
h3,
p,
dl {
  margin: 0 0 6px;
}
h3 {
  font-size: inherit;
}
dt {
  color: var(--zz-text-secondary);
}
dd {
  margin: 0 0 4px;
}
summary {
  cursor: pointer;
}
pre {
  font: inherit;
  white-space: pre-wrap;
}
.error {
  color: var(--zz-danger);
}
button {
  margin-top: 6px;
  padding: 4px 8px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
}
button:hover:enabled {
  background: var(--zz-bg-hover);
}
</style>
