<script setup lang="ts">
import type { AgentBatch, AgentBatchReceipt, IpcInput } from '@zznote/shared';
import { computed, ref } from 'vue';
import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { useTreeStore } from '../stores/tree';
import { useVaultStore } from '../stores/vault';

type BatchKey = Omit<IpcInput<'ai.applyAgentBatch'>, 'dirtyPaths' | 'retry'>;
const props = defineProps<{
  plan: AgentBatch;
  previous?: AgentBatchReceipt | undefined;
  context?: BatchKey | undefined;
}>();
const vault = useVaultStore();
const tree = useTreeStore();
const working = ref(false);
const local = ref<AgentBatchReceipt>();
const error = ref('');
const receipt = computed(() => local.value ?? props.previous);
const rows = computed(() => [
  ...(receipt.value?.steps ?? []),
  ...(receipt.value?.references ?? []),
]);
const counts = computed(() => ({
  done: rows.value.filter((row) => row?.status === 'done').length,
  remaining: rows.value.filter((row) => row?.status !== 'done').length,
}));
const retry = computed(() => Boolean(receipt.value && counts.value.remaining));

async function confirm(): Promise<void> {
  const context = props.context;
  if (!context || working.value || vault.currentId !== context.vaultId) return;
  const previous = receipt.value;
  working.value = true;
  error.value = '';
  try {
    const applied = await unwrap(
      window.zz.ai.applyAgentBatch({
        ...context,
        retry: retry.value,
        dirtyPaths: vault.tabs.filter((tab) => tab.dirty).map((tab) => tab.relPath),
      }),
    );
    local.value = applied;
    if (vault.currentId !== context.vaultId || vault.loading) return;
    for (const [index, step] of props.plan.steps.entries()) {
      if (
        step.kind !== 'move' ||
        applied.steps[index]?.status !== 'done' ||
        previous?.steps[index]?.status === 'done'
      )
        continue;
      const affected = vault.tabs
        .map((tab) => tab.relPath)
        .filter((file) => file === step.from || file.startsWith(`${step.from}/`));
      for (const file of affected) vault.renameTab(file, step.to + file.slice(step.from.length));
    }
    await tree.reload();
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section class="agent-batch">
    <h3>{{ t('agentBatch') }}</h3>
    <ol class="steps">
      <li
        v-for="(step, index) in plan.steps"
        :key="index"
        :data-status="receipt?.steps[index]?.status"
      >
        <template v-if="step.kind === 'mkdir'"
          >{{ t('agentMkdir') }} <code>{{ step.path }}</code></template
        >
        <template v-else
          ><code>{{ step.from }}</code
          ><span class="arrow">→</span><code>{{ step.to }}</code></template
        >
        <small v-if="receipt?.steps[index]">{{
          receipt.steps[index]?.reason || t(`agentRow_${receipt.steps[index]!.status}`)
        }}</small>
      </li>
    </ol>
    <details v-if="plan.references.length" open>
      <summary>{{ t('agentReferences', { count: String(plan.references.length) }) }}</summary>
      <ul class="references">
        <li v-for="(ref, index) in plan.references" :key="ref.path">
          <code>{{ ref.path }}</code>
          <small v-if="receipt?.references[index]">{{
            receipt.references[index]?.reason || t(`agentRow_${receipt.references[index]!.status}`)
          }}</small>
          <ul>
            <template v-for="patch in ref.patches" :key="patch.step">
              <li v-for="(change, n) in patch.changes" :key="n">
                <small>{{ t('renameRefsLine', { line: String(change.line) }) }}</small>
                <code>{{ change.from }}</code><span class="arrow">→</span
                ><code>{{ change.to }}</code>
              </li>
            </template>
          </ul>
        </li>
      </ul>
    </details>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="receipt" role="status">
      {{
        t('agentBatchSummary', { done: String(counts.done), remaining: String(counts.remaining) })
      }}
    </p>
    <button
      v-if="context && (!receipt || retry)"
      type="button"
      :disabled="working"
      @click="confirm"
    >
      {{ t(working ? 'agentApplying' : retry ? 'agentBatchRetry' : 'agentBatchApply') }}
    </button>
  </section>
</template>

<style scoped>
.agent-batch {
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  font-size: var(--zz-font-sm);
  overflow-wrap: anywhere;
}
h3,
p {
  margin: 0 0 6px;
}
h3 {
  font-size: inherit;
}
ol,
ul {
  margin: 4px 0 8px;
  padding-inline-start: 19px;
}
li {
  margin: 4px 0;
}
code {
  font: inherit;
}
.arrow {
  margin: 0 4px;
  color: var(--zz-text-secondary);
}
small {
  display: block;
  color: var(--zz-text-secondary);
}
.error {
  color: var(--zz-danger);
}
button {
  padding: 4px 8px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
}
</style>
