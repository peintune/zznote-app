<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import type { AgentPlan } from '@zznote/shared';

import type { ConversationMessage } from '../composables/useConversation';
import { t } from '../i18n/zh-CN';
import type { AskStage, RetrievalProgress } from '../lib/ask-progress';
import AskReply from './AskReply.vue';
import AskRetrieval from './AskRetrieval.vue';

const props = defineProps<{
  messages: ConversationMessage[];
  pending: string | null;
  streamed: string;
  stage: AskStage | null;
  cancelling: boolean;
  configured: boolean;
  hasVault: boolean;
  error: string | null;
  paused: boolean;
  retrieval: RetrievalProgress;
  plan: AgentPlan;
  conversationId: string | null;
  vaultId: string | null;
  busy: boolean;
  allowVaultChanges: boolean;
}>();

const emit = defineEmits<{ open: [relPath: string, line?: number] }>();
const thread = ref<HTMLElement | null>(null);
let pinned = true;

function onScroll(): void {
  const el = thread.value;
  if (el) pinned = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
}

function scrollToLatest(): void {
  if (pinned && thread.value) thread.value.scrollTop = thread.value.scrollHeight;
}

onMounted(scrollToLatest);
watch(
  () => props.pending,
  (pending) => {
    if (pending) pinned = true;
  },
);
watch(
  () => [props.messages, props.pending, props.streamed, props.error, props.retrieval, props.plan],
  async () => {
    await nextTick();
    scrollToLatest();
  },
);

function stageHint(): string {
  if (props.cancelling) return t('convCancelling');
  if (props.stage === 'generate') return t('askStageGenerate');
  if (props.stage === 'judge') return t('askStageJudge');
  return t('askSearchingHint');
}
</script>

<template>
  <div ref="thread" class="ask-thread" @scroll.passive="onScroll">
    <p v-if="error && !paused" class="error" role="alert">
      {{ error }}
    </p>
    <template v-for="(message, index) in messages" :key="message.id">
      <p v-if="message.role === 'user'" class="question">
        {{ message.content }}
      </p>
      <template v-else>
        <AskRetrieval
          v-if="!pending && index === messages.length - 1 && retrieval.candidateCount"
          :progress="retrieval"
          :stage="null"
          :active="false"
          :stopped="message.status === 'cancelled'"
        />
        <AskReply
          :message="message"
          :document-context="vaultId && conversationId ? { vaultId, conversationId } : undefined"
          :scoped="Boolean(messages[index - 1]?.scope?.file || messages[index - 1]?.scope?.folder)"
          :action-context="
            allowVaultChanges && !busy && index === messages.length - 1 && vaultId && conversationId
              ? { vaultId, conversationId }
              : undefined
          "
          @open="(path, line) => emit('open', path, line)"
        />
      </template>
    </template>
    <p v-if="error && !pending && streamed" class="answer partial">
      {{ streamed }}
    </p>
    <template v-if="pending">
      <p class="question">
        {{ pending }}
      </p>
      <ol v-if="plan.length" class="agent-plan" :aria-label="t('agentPlan')">
        <li v-for="(step, index) in plan" :key="index" :data-status="step.status">
          {{ step.content }} <small>{{ t(`agentStep_${step.status}`) }}</small>
        </li>
      </ol>
      <AskRetrieval
        v-if="retrieval.candidateCount"
        :progress="retrieval"
        :stage="stage"
        :active="stage !== null"
        :stopped="cancelling"
      />
      <p v-else class="stage-hint" role="status">{{ stageHint() }}</p>
      <p v-if="streamed" class="answer streaming">
        {{ streamed }}
      </p>
    </template>
    <p v-else-if="!paused && !error && messages.length === 0" class="empty">
      {{ !hasVault ? t('convNoVault') : configured ? t('askAgentIdle') : t('askIdleSearchOnly') }}
    </p>
  </div>
</template>

<style scoped>
.ask-thread {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 16px;
  overflow-wrap: anywhere;
}

.question {
  align-self: flex-end;
  max-width: 90%;
  margin: 4px 0 24px;
  padding: var(--zz-space-2) var(--zz-space-3);
  border-radius: 10px 10px 3px 10px;
  background: var(--zz-bg-selected);
  white-space: pre-wrap;
}

.error,
.stage-hint,
.empty {
  font-size: var(--zz-font-sm);
}

.agent-plan {
  margin: 0 0 12px;
  padding-inline-start: 22px;
  font-size: var(--zz-font-sm);
}

.agent-plan small {
  color: var(--zz-text-secondary);
}

.error {
  margin: 0 0 var(--zz-space-2);
  color: var(--zz-danger);
}

.stage-hint {
  margin: 0 0 var(--zz-space-2);
  color: var(--zz-text-secondary);
}

.empty {
  margin: auto;
  padding: var(--zz-space-3);
  color: var(--zz-text-secondary);
  text-align: center;
}

.streaming {
  margin: 0 0 var(--zz-space-3);
  line-height: 1.75;
  white-space: pre-wrap;
}

.streaming::after {
  content: '▍';
  color: var(--zz-text-tertiary);
}
</style>
