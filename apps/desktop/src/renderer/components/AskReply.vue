<script setup lang="ts">
import { computed, ref } from 'vue';
import { plainNoteExcerpt, visibleModelText } from '@zznote/shared';

import type { ConversationMessage } from '../composables/useConversation';
import { t } from '../i18n/zh-CN';
import { splitAnswer } from '../lib/answer-parts';
import { formatTimings } from '../lib/ask-timings';
import { errorText, unwrap } from '../lib/ipc';
import AskAgentAction from './AskAgentAction.vue';
import AskAgentBatch from './AskAgentBatch.vue';
import AskAgentDocument from './AskAgentDocument.vue';
import MarkdownAnswer from './MarkdownAnswer.vue';

const props = defineProps<{
  message: ConversationMessage;
  scoped: boolean;
  actionContext?: { vaultId: string; conversationId: string } | undefined;
  documentContext?: { vaultId: string; conversationId: string } | undefined;
}>();
const emit = defineEmits<{ open: [relPath: string, line?: number] }>();
const sources = computed(() => props.message.sources ?? []);
const meta = computed(() => props.message.meta);
const answer = computed(() => visibleModelText(props.message.content));
const visibleSources = computed(() => {
  if (meta.value?.mode === 'search') return sources.value;
  const cited = new Set(
    splitAnswer(answer.value, sources.value.length).flatMap((part) => part.cites),
  );
  return cited.size
    ? sources.value.filter((source) => cited.has(source.index))
    : sources.value.filter((source) => !/\.html?$/i.test(source.path));
});
const hops = computed(() => meta.value?.trace?.hops ?? []);
const timings = computed(() => meta.value?.timings);
const linkError = ref('');

async function openWeb(url: string): Promise<void> {
  linkError.value = '';
  try {
    await unwrap(window.zz.app.openExternal({ url }));
  } catch (cause) {
    linkError.value = errorText(cause);
  }
}

function openSource(source: (typeof sources.value)[number] | undefined): void {
  if (source) emit('open', source.path, source.line > 0 ? source.line : undefined);
}
</script>

<template>
  <article class="reply" :data-status="message.status">
    <template v-if="message.status !== 'done'">
      <MarkdownAnswer
        v-if="message.status === 'cancelled' && answer"
        class="partial"
        :markdown="answer"
        @external="openWeb"
      />
      <p class="mode-hint">
        {{ message.status === 'cancelled' ? t('convCancelled') : t('convFailed') }}
      </p>
    </template>
    <template v-else>
      <template v-if="meta?.mode === 'answer' || meta?.mode === 'agent'">
        <p v-if="meta.degraded" class="degraded">
          {{ t('askDegraded') }}
        </p>
        <MarkdownAnswer
          v-if="answer || message.content === answer"
          :markdown="answer"
          :sources="sources"
          @cite="openSource(sources[$event - 1])"
          @external="openWeb"
        />
        <p v-else class="mode-hint">{{ t('agentToolMarkup') }}</p>
      </template>
      <p v-else class="mode-hint">
        {{ t('askSearchOnlyHint', { count: String(sources.length) }) }}
      </p>

      <p v-if="sources.length === 0 && meta?.mode !== 'agent'" class="mode-hint">
        {{ scoped ? t('askScopedEmpty') : t('askNoEvidence') }}
      </p>

      <section v-for="source in visibleSources" :key="source.index" class="source">
        <button type="button" class="source-head" @click="openSource(source)">
          <span class="badge">{{ source.index }}</span>
          <span class="source-title">{{ source.title }}</span>
          <span class="source-path" :title="source.path">{{ source.path }}</span>
        </button>
        <p v-if="meta?.mode === 'search'" class="source-text">
          {{ plainNoteExcerpt(source.snippet) }}
        </p>
        <details v-else class="source-preview">
          <summary>{{ t('workspaceSnippet') }}</summary>
          <p class="source-text">{{ plainNoteExcerpt(source.snippet) }}</p>
        </details>
      </section>

      <details v-if="meta?.webSources?.length" class="trace" open>
        <summary>{{ t('agentWebSources') }}</summary>
        <ul>
          <li v-for="(source, index) in meta.webSources" :key="index">
            <button type="button" class="web-source" @click="openWeb(source.url)">
              {{ t('agentWebSource', { index: String(index + 1) }) }} · {{ source.title }}
            </button>
            <span v-if="source.asOf" class="trace-count">
              {{ t('agentWebAsOf', { time: source.asOf }) }}
            </span>
            <span v-else-if="source.kind === 'page'" class="trace-count">
              {{ t('agentWebBody') }}
            </span>
            <span v-else class="trace-count">{{ t('agentWebSnippet') }}</span>
          </li>
        </ul>
      </details>
      <p v-if="linkError" role="alert">{{ linkError }}</p>
      <template v-for="(action, index) in meta?.actions" :key="index">
        <AskAgentBatch
          v-if="action.kind === 'batch'"
          :plan="action"
          :previous="meta?.batches?.find((entry) => entry.index === index)?.receipt"
          :context="
            actionContext
              ? { ...actionContext, messageId: message.id, actionIndex: index }
              : undefined
          "
        />
        <AskAgentDocument
          v-else-if="action.kind === 'document'"
          :document="action"
          :context="
            documentContext
              ? { ...documentContext, messageId: message.id, actionIndex: index }
              : undefined
          "
        />
        <AskAgentAction
          v-else
          :action="action"
          :message-id="message.id"
          :action-index="index"
          :applied="Boolean(meta?.appliedActions?.includes(index))"
          :context="actionContext"
        />
      </template>

      <details v-if="hops.length || timings || meta?.rewritten" class="trace">
        <summary>{{ t('askTrace') }}</summary>
        <p v-if="timings" class="trace-timings">
          {{ formatTimings(timings, t) }}
        </p>
        <p v-if="meta?.rewritten" class="trace-timings">
          {{ t('convRewritten', { question: meta.rewritten }) }}
        </p>
        <ul v-if="hops.length">
          <li v-for="hop in hops" :key="hop.hop">
            {{ t('askTraceHop', { hop: String(hop.hop + 1), terms: hop.terms.join(' ') || '—' }) }}
            <span class="trace-count">
              {{
                t('askTraceCount', {
                  candidates: String(hop.candidates),
                  added: String(hop.added),
                })
              }}
            </span>
          </li>
        </ul>
      </details>
    </template>
  </article>
</template>

<style scoped src="../styles/ask-reply.css"></style>
