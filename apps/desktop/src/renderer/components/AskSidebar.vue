<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, nextTick, ref, watch } from 'vue';

import { useConversation } from '../composables/useConversation';
import { useSidebarResize } from '../composables/useSidebarResize';
import { t } from '../i18n/zh-CN';
import { unwrap } from '../lib/ipc';
import { useAssistantShortcutStore } from '../stores/assistant-shortcut';
import { DEFAULT_ASK_WIDTH, useUiStore } from '../stores/ui';
import { useVaultStore } from '../stores/vault';
import AskAccountBar from './AskAccountBar.vue';
import AskComposer from './AskComposer.vue';
import AskHistoryMenu from './AskHistoryMenu.vue';
import AskThread from './AskThread.vue';
import ZzIcon from './ZzIcon.vue';
const props = defineProps<{
  visible: boolean;
  width: number;
  standalone?: boolean;
  standaloneActivePath?: string | null;
  syncing?: boolean;
}>();
const emit = defineEmits<{ close: []; open: [relPath: string, line?: number]; settings: [] }>();
const ui = useUiStore();
const assistantShortcut = useAssistantShortcutStore();
const vault = useVaultStore();
const { currentId, loading: vaultLoading } = storeToRefs(vault);
const activePath = computed(() =>
  props.standalone ? (props.standaloneActivePath ?? null) : vault.activePath,
);
const {
  ask,
  activeId,
  title,
  messages,
  history,
  scopeChoice,
  includeCode,
  pendingQuestion,
  pendingAgent,
  pendingAgentModelChanged,
  pauseNotice,
  busy,
  error,
  refreshHistory,
  select,
  refreshPendingModel,
  newConversation,
  send,
  resumeAgent,
  startQuestion,
  rename,
  remove,
  clearHistory,
} = useConversation({ vaultId: currentId, vaultLoading, activePath });
const { asking, cancelling, streamed, stage, retrieval, plan, error: askError } = ask;
const resize = useSidebarResize({
  getWidth: () => props.width,
  setWidth: ui.setAskWidth,
  defaultWidth: DEFAULT_ASK_WIDTH,
  direction: -1,
});
const accountBar = ref<InstanceType<typeof AskAccountBar> | null>(null);
watch(askError, (value) => {
  if (value && /积分不足|余额不足|登录已过期|登录后使用内置/.test(value)) accountBar.value?.open();
});
const question = ref('');
const composer = ref<InstanceType<typeof AskComposer> | null>(null);
const configured = ref(false);
const vaultReady = computed(() => vault.hasVault && !vault.loading && !props.syncing);
const storageRecovered = ref(false);
const recoveryDismissed = ref(false);
const storageUnavailable = ref(false);
const heading = computed(
  () => title.value || t(configured.value ? 'askTitle' : 'askTitleSearchOnly'),
);

async function refreshStatus(): Promise<void> {
  try {
    const status = await unwrap(window.zz.ai.status({}));
    configured.value = status.configured;
    storageRecovered.value ||= status.conversationStorageRecovered === true;
    storageUnavailable.value = status.conversationStorageUnavailable === true;
  } catch {
    configured.value = false;
  }
}

async function focusComposer(): Promise<void> {
  await nextTick();
  if (props.visible) composer.value?.focus();
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    void refreshStatus();
    void refreshPendingModel();
    void focusComposer();
  },
  { immediate: true },
);

watch([currentId, vaultLoading], () => {
  question.value = '';
  if (vaultReady.value && document.activeElement === document.body) void focusComposer();
});

async function submit(): Promise<void> {
  if (!vaultReady.value || busy.value || !question.value.trim()) return;
  if (!(await accountBar.value?.ensureAccess())) return;
  const text = question.value;
  question.value = '';
  await send(text);
  if (document.activeElement === document.body) void focusComposer();
}

function startNew(): void {
  question.value = '';
  newConversation();
  void focusComposer();
}

function onOpen(path: string, line?: number): void {
  if (vaultReady.value) emit('open', path, line);
}

defineExpose({
  async start(questionText: string) {
    if (!vaultReady.value) return;
    if (!(await accountBar.value?.ensureAccess())) {
      question.value = questionText;
      return;
    }
    question.value = '';
    void startQuestion(questionText).then(() => {
      if (document.activeElement === document.body) void focusComposer();
    });
  },
});
</script>

<template>
  <aside
    id="assistant-sidebar"
    class="ask-sidebar"
    :class="{ 'ask-sidebar--standalone': standalone }"
    :aria-label="t(configured ? 'askTitle' : 'askTitleSearchOnly')"
    @keydown.esc.stop="emit('close')"
  >
    <div
      v-if="!standalone"
      class="resize-handle"
      :class="{ dragging: resize.dragging.value }"
      role="separator"
      tabindex="0"
      aria-orientation="vertical"
      aria-controls="ask-sidebar-thread"
      :aria-label="t('convResize')"
      :aria-valuemin="320"
      :aria-valuemax="ui.askWidthLimit"
      :aria-valuenow="width"
      @pointerdown="resize.start"
      @dblclick="resize.reset"
      @keydown.left.prevent="ui.setAskWidth(width + 16)"
      @keydown.right.prevent="ui.setAskWidth(width - 16)"
    />

    <div class="ask-sheet">
      <header class="ask-header">
        <div class="ask-heading" :class="{ 'zz-drag': standalone }">
          <h2 :title="heading">{{ heading }}</h2>
          <button
            v-if="assistantShortcut.caption"
            type="button"
            class="ask-shortcut zz-no-drag"
            :class="{ 'window-shortcut': standalone }"
            :title="t('assistantShortcutSettings')"
            @click="emit('settings')"
          >
            {{ assistantShortcut.caption }}
          </button>
        </div>
        <slot name="header-actions" />
        <button
          type="button"
          class="icon-button"
          :title="t('convNew')"
          :aria-label="t('convNew')"
          :disabled="busy || !vaultReady"
          @click="startNew"
        >
          <ZzIcon name="plus" :size="15" />
        </button>
        <AskHistoryMenu
          v-if="visible && !vaultLoading"
          :key="currentId ?? ''"
          :items="history"
          :active-id="activeId"
          :busy="busy"
          :disabled="!vaultReady"
          @load="refreshHistory"
          @select="
            (id) => {
              question = '';
              void select(id);
            }
          "
          @rename="rename"
          @remove="remove"
          @clear="clearHistory"
        />

        <button
          type="button"
          class="close icon-button"
          :title="t('askClose')"
          :aria-label="t('askClose')"
          @click="emit('close')"
        >
          <ZzIcon name="close" :size="15" />
        </button>
      </header>

      <AskAccountBar
        ref="accountBar"
        :visible="visible"
        :working="asking"
        @changed="refreshStatus"
        @settings="emit('settings')"
      />
      <div v-if="storageRecovered && !recoveryDismissed" class="storage-notice" role="status">
        <span>{{ t('convRecovered') }}</span>
        <button
          type="button"
          class="icon-button"
          :title="t('askClose')"
          :aria-label="t('askClose')"
          @click="recoveryDismissed = true"
        >
          <ZzIcon name="close" :size="13" />
        </button>
      </div>
      <p v-if="storageUnavailable" class="storage-notice" role="status">
        {{ t('convStorageUnavailable') }}
      </p>
      <p v-if="!configured && vault.hasVault && messages.length === 0" class="notice">
        {{ t('askNoAiHint') }}
      </p>
      <AskThread
        id="ask-sidebar-thread"
        :key="activeId ?? ''"
        :messages="messages"
        :pending="pendingQuestion"
        :streamed="streamed"
        :stage="stage"
        :cancelling="cancelling"
        :configured="configured"
        :has-vault="vault.hasVault"
        :error="error ?? askError"
        :paused="Boolean(pendingAgent && !pendingQuestion)"
        :retrieval="retrieval"
        :plan="plan"
        :conversation-id="activeId"
        :vault-id="vaultReady ? currentId : null"
        :busy="busy"
        :allow-vault-changes="!standalone"
        @open="onOpen"
      />
      <div v-if="pendingAgent && !pendingQuestion" class="agent-resume">
        <p>{{ pendingAgent.question }}</p>
        <p class="agent-resume-reason" :role="error || askError ? 'alert' : 'status'">
          {{ pauseNotice }}
        </p>
        <button type="button" :disabled="busy || !vaultReady" @click="resumeAgent">
          {{ t(pendingAgentModelChanged ? 'agentRestartWithModel' : 'agentResume') }}
        </button>
      </div>
      <AskComposer
        ref="composer"
        v-model:question="question"
        v-model:scope="scopeChoice"
        v-model:include-code="includeCode"
        :active-path="activePath"
        :busy="busy"
        :asking="asking"
        :cancelling="cancelling"
        :configured="configured"
        :has-vault="vaultReady"
        @submit="submit"
        @stop="ask.cancel"
      />
    </div>
  </aside>
</template>

<style scoped src="../styles/ask-sidebar.css"></style>
