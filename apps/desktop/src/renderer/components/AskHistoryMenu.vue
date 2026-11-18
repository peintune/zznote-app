<script setup lang="ts">
import { nextTick, onScopeDispose, ref } from 'vue';

import type { ConversationSummary } from '../composables/useConversation';
import { t } from '../i18n/zh-CN';
import ZzIcon from './ZzIcon.vue';

type Action = { kind: 'clear' } | { kind: 'rename' | 'delete'; item: ConversationSummary };

const props = defineProps<{
  items: ConversationSummary[];
  activeId: string | null;
  busy: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{
  load: [];
  select: [id: string];
  rename: [id: string, title: string];
  remove: [id: string];
  clear: [];
}>();

const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const popup = ref<HTMLElement | null>(null);
const dialog = ref<HTMLDialogElement | null>(null);
const opened = ref(false);
const action = ref<Action | null>(null);
const name = ref('');

function closeMenu(): void {
  opened.value = false;
  window.removeEventListener('pointerdown', outside);
}

function outside(event: PointerEvent): void {
  if (action.value) return;
  if (event.target instanceof Node && !root.value?.contains(event.target)) closeMenu();
}

async function toggleMenu(): Promise<void> {
  if (opened.value) {
    closeMenu();
    return;
  }
  opened.value = true;
  window.addEventListener('pointerdown', outside);
  emit('load');
  await nextTick();
  popup.value?.focus();
}

function escapeMenu(event: KeyboardEvent): void {
  if (!opened.value || action.value) return;
  event.stopPropagation();
  event.preventDefault();
  closeMenu();
  trigger.value?.focus();
}

function select(id: string): void {
  emit('select', id);
  closeMenu();
  trigger.value?.focus();
}

async function openAction(next: Action): Promise<void> {
  action.value = next;
  if (next.kind === 'rename') name.value = next.item.title;
  await nextTick();
  dialog.value?.showModal();
}

function closeAction(): void {
  dialog.value?.close();
  action.value = null;
}

function confirmAction(): void {
  const current = action.value;
  if (!current || props.busy) return;
  if (current.kind === 'rename') {
    const title = name.value.trim();
    if (!title) return;
    emit('rename', current.item.id, title);
  } else if (current.kind === 'delete') emit('remove', current.item.id);
  else emit('clear');
  closeAction();
}

onScopeDispose(closeMenu);
</script>

<template>
  <div
    ref="root"
    class="history"
    @keydown.esc="escapeMenu"
  >
    <button
      ref="trigger"
      type="button"
      class="icon-button"
      :title="t('convHistory')"
      :aria-label="t('convHistory')"
      :aria-expanded="opened"
      :disabled="disabled || (busy && !opened)"
      @click="toggleMenu"
    >
      <ZzIcon
        name="history"
        :size="15"
      />
    </button>
    <section
      v-if="opened"
      ref="popup"
      class="history-menu"
      :aria-label="t('convHistory')"
      :aria-busy="busy"
      tabindex="-1"
    >
      <ul
        v-if="items.length"
        class="history-list"
      >
        <li
          v-for="item in items"
          :key="item.id"
          class="history-row"
        >
          <button
            type="button"
            class="history-title"
            :class="{ active: activeId === item.id }"
            :aria-current="activeId === item.id"
            :title="item.title || t('convUntitled')"
            :disabled="busy"
            @click="select(item.id)"
          >
            {{ item.title || t('convUntitled') }}
          </button>
          <button
            type="button"
            class="icon-button"
            :title="t('convRename')"
            :aria-label="t('convRename')"
            :disabled="busy"
            @click="openAction({ kind: 'rename', item })"
          >
            <ZzIcon
              name="edit"
              :size="13"
            />
          </button>
          <button
            type="button"
            class="icon-button danger"
            :title="t('convDelete')"
            :aria-label="t('convDelete')"
            :disabled="busy"
            @click="openAction({ kind: 'delete', item })"
          >
            <ZzIcon
              name="trash"
              :size="13"
            />
          </button>
        </li>
      </ul>
      <p
        v-else
        class="history-empty"
      >
        {{ busy ? t('convHistoryLoading') : t('convHistoryEmpty') }}
      </p>
      <button
        v-if="items.length"
        type="button"
        class="history-clear danger"
        :disabled="busy"
        @click="openAction({ kind: 'clear' })"
      >
        {{ t('convClear') }}
      </button>
    </section>

    <Teleport to="body">
      <dialog
        v-if="action"
        ref="dialog"
        class="history-dialog"
        aria-labelledby="ask-history-heading"
        @cancel.prevent="closeAction"
      >
        <form novalidate @submit.prevent="confirmAction">
          <h2 id="ask-history-heading">
            {{
              t(
                action.kind === 'rename'
                  ? 'convRename'
                  : action.kind === 'delete'
                    ? 'convDelete'
                    : 'convClear',
              )
            }}
          </h2>

          <input
            v-if="action.kind === 'rename'"
            v-model="name"
            :aria-label="t('convTitle')"
            maxlength="80"
            required
            autofocus
          >
          <p v-else>
            {{
              action.kind === 'delete'
                ? t('convDeleteConfirm', { title: action.item.title || t('convUntitled') })
                : t('convClearConfirm')
            }}
          </p>
          <footer>
            <button
              type="button"
              :autofocus="action.kind !== 'rename'"
              @click="closeAction"
            >
              {{ t('convCancel') }}
            </button>
            <button
              type="submit"
              :class="action.kind === 'rename' ? 'primary' : 'danger'"
              :disabled="busy || (action.kind === 'rename' && !name.trim())"
            >
              {{
                t(
                  action.kind === 'rename'
                    ? 'convSave'
                    : action.kind === 'delete'
                      ? 'convDelete'
                      : 'convClear',
                )
              }}
            </button>
          </footer>
        </form>
      </dialog>
    </Teleport>
  </div>
</template>

<style scoped src="../styles/ask-history.css"></style>
