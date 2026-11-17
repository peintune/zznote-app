<!--
  快速搜索面板（RET-01）。

  Cmd+P 打开文件名模式，Cmd+Shift+F 打开全文模式；面板内 Tab 切换。
  键盘：↑↓ 移动、回车打开、Esc 关闭。
-->
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';

import { useQuickSearch } from '../composables/useQuickSearch';
import { t } from '../i18n/zh-CN';
import { useVaultStore } from '../stores/vault';
import SearchResults from './SearchResults.vue';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{ initialMode: 'files' | 'full' }>();
const emit = defineEmits<{ close: [] }>();

const vault = useVaultStore();
const input = ref<HTMLInputElement | null>(null);

const search = useQuickSearch((path) => {
  vault.openTab(path);
  emit('close');
});

const placeholder = computed(() =>
  search.mode.value === 'files' ? t('searchFilesPlaceholder') : t('searchFullPlaceholder'),
);

onMounted(async () => {
  await search.open(props.initialMode);
  await nextTick();
  input.value?.focus();
});

watch(
  () => search.mode.value,
  async () => {
    await nextTick();
    input.value?.focus();
  },
);

function onKeydown(event: KeyboardEvent): void {
  switch (event.key) {
    case 'Escape':
      event.preventDefault();
      emit('close');
      break;
    case 'ArrowDown':
      event.preventDefault();
      search.moveCursor(1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      search.moveCursor(-1);
      break;
    case 'Enter':
      event.preventDefault();
      search.confirm();
      break;
    case 'Tab':
      event.preventDefault();
      search.mode.value = search.mode.value === 'files' ? 'full' : 'files';
      break;
    default:
      break;
  }
}
</script>

<template>
  <div class="backdrop" @mousedown.self="emit('close')">
    <div class="palette">
      <div class="input-row">
        <ZzIcon name="search" :size="15" class="icon" />
        <input
          ref="input"
          v-model="search.query.value"
          class="input"
          :placeholder="placeholder"
          @keydown="onKeydown"
        />
        <span v-if="search.loading.value" class="hint">{{ t('vaultLoading') }}</span>
        <span v-else class="count">{{ search.count.value }}</span>
      </div>

      <div class="modes">
        <button
          :class="{ active: search.mode.value === 'files' }"
          @click="search.mode.value = 'files'"
        >
          {{ t('searchModeFiles') }}
        </button>
        <button
          :class="{ active: search.mode.value === 'full' }"
          @click="search.mode.value = 'full'"
        >
          {{ t('searchModeFull') }}
        </button>
      </div>

      <SearchResults
        :mode="search.mode.value"
        :files="search.files.value"
        :full="search.full.value"
        :cursor="search.cursor.value"
        :error="search.error.value"
        @pick="
          (index) => {
            search.cursor.value = index;
            search.confirm();
          }
        "
      />

      <div class="footer">
        <span>↑↓ {{ t('searchHintMove') }}</span>
        <span>↵ {{ t('searchHintOpen') }}</span>
        <span>Tab {{ t('searchHintSwitch') }}</span>
        <span>Esc {{ t('commonClose') }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: 12vh;
  background: rgba(0, 0, 0, 0.32);
}

.palette {
  width: min(640px, 92vw);
  max-height: 64vh;
  display: flex;
  flex-direction: column;
  border-radius: var(--zz-radius-lg);
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  box-shadow: var(--zz-shadow-lg);
  overflow: hidden;
}

.input-row {
  display: flex;
  align-items: center;
  gap: var(--zz-space-2);
  padding: var(--zz-space-3) var(--zz-space-4);
  border-bottom: 1px solid var(--zz-border-subtle);
}

.icon {
  color: var(--zz-text-tertiary);
}

.input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  color: var(--zz-text-primary);
  font-family: inherit;
  font-size: var(--zz-font-lg);
}

.hint,
.count {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.modes {
  display: flex;
  gap: var(--zz-space-1);
  padding: var(--zz-space-2) var(--zz-space-3) 0;
}

.modes button {
  padding: 2px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.modes button.active {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

/* 高亮：用背景色而非加粗，避免中文加粗后字形挤在一起 */

.footer {
  display: flex;
  gap: var(--zz-space-4);
  padding: var(--zz-space-2) var(--zz-space-4);
  border-top: 1px solid var(--zz-border-subtle);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}
</style>
