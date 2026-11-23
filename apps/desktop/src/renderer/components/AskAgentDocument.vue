<script setup lang="ts">
import type { AgentDocument, AgentFormat, IpcInput } from '@zznote/shared';
import { onMounted, ref } from 'vue';
import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { useVaultStore } from '../stores/vault';

type Operation = IpcInput<'ai.agentDocument'>;
const props = defineProps<{
  document: AgentDocument;
  context?: Pick<Operation, 'vaultId' | 'conversationId' | 'messageId' | 'actionIndex'> | undefined;
}>();
const vault = useVaultStore();
const documentState = ref(props.document);
const preview = ref('');
const working = ref(false);
const status = ref('');
const error = ref('');

type Request =
  { operation: 'preview' | 'status' } | { operation: 'save' | 'retry'; format: AgentFormat };
async function run(request: Request): Promise<void> {
  if (!props.context || working.value || vault.currentId !== props.context.vaultId) return;
  working.value = true;
  error.value = '';
  status.value = '';
  try {
    const result = await unwrap(window.zz.ai.agentDocument({ ...props.context, ...request }));
    documentState.value = result.document;
    if (result.preview) preview.value = result.preview;
    if (result.saved) status.value = t('agentDocumentSaved');
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    working.value = false;
  }
}
onMounted(() => {
  void run({ operation: 'status' });
});
</script>

<template>
  <section class="agent-document">
    <h3>{{ documentState.title }}</h3>
    <div v-if="context" class="actions">
      <button
        type="button"
        :disabled="working"
        @click="preview ? (preview = '') : run({ operation: 'preview' })"
      >
        {{ t(preview ? 'agentClosePreview' : 'agentPreviewDocument') }}
      </button>
      <button
        v-for="file in documentState.formats"
        :key="file.format"
        type="button"
        :disabled="working"
        @click="run({ operation: file.status === 'ready' ? 'save' : 'retry', format: file.format })"
      >
        {{
          t(file.status === 'ready' ? 'agentSaveFormat' : 'agentRetryFormat', {
            format: t(`agentFormat_${file.format}`),
          })
        }}
      </button>
    </div>
    <iframe
      v-if="preview"
      sandbox=""
      :srcdoc="preview"
      :title="documentState.title"
      referrerpolicy="no-referrer"
    />
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.agent-document {
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  font-size: var(--zz-font-sm);
}
h3,
p {
  margin: 0 0 6px;
}
h3 {
  font-size: inherit;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
button {
  padding: 4px 8px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
}
iframe {
  width: 100%;
  height: 310px;
  margin-top: 8px;
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: white;
}
.error {
  color: var(--zz-danger);
}
</style>
