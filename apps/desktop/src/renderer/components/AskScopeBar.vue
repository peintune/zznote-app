<!--
  问笔记的范围选择（AI-12）。

  三选一：整个笔记库 / 当前文件夹 / 当前这一篇。「当前」指提问时正打开着的那篇笔记，
  所以这一条只在有笔记打开时才出现可选项。

  默认「整个笔记库」，并且**默认只在文档类里找**：含代码的库里命中的会是变量名而不是笔记。
  需要找代码时勾「也搜代码和网页」。
-->
<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue';

import { availableScopes, folderOf, type ScopeKind } from '../lib/ask-scope';
import { t } from '../i18n/zh-CN';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{
  activePath: string | null;
  scope: ScopeKind;
  includeCode: boolean;
  disabled: boolean;
}>();

const emit = defineEmits<{
  'update:scope': [value: ScopeKind];
  'update:includeCode': [value: boolean];
}>();

const opened = ref(false);
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
function outside(event: PointerEvent): void {
  if (event.target instanceof Node && !root.value?.contains(event.target)) opened.value = false;
}
onMounted(() => window.addEventListener('pointerdown', outside));
onScopeDispose(() => window.removeEventListener('pointerdown', outside));
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) opened.value = false;
  },
);
function close(): void {
  opened.value = false;
  trigger.value?.focus();
}
function escape(event: KeyboardEvent): void {
  if (!opened.value) return;
  event.stopPropagation();
  event.preventDefault();
  close();
}
function choose(kind: ScopeKind): void {
  emit('update:scope', kind);
  opened.value = false;
  void nextTick(() => trigger.value?.focus());
}

function focusout(event: FocusEvent): void {
  // 原生控件点击的中间态可能暂时没有 activeElement；只在明确移到外部时收起。
  if (event.relatedTarget instanceof Node && !root.value?.contains(event.relatedTarget)) {
    opened.value = false;
  }
}

const options = computed(() => availableScopes(props.activePath));

/** 当前选择不可用时按「整个库」显示，与 `toAskScope` 的回退一致。 */
const effective = computed<ScopeKind>(() =>
  options.value.includes(props.scope) ? props.scope : 'vault',
);

function label(kind: ScopeKind): string {
  if (kind === 'vault') return t('askScopeVault');
  const path = props.activePath ?? '';
  if (kind === 'folder')
    return t('askScopeFolder', { name: folderOf(path).split('/').pop() ?? '' });
  const file = path.split('/').pop() ?? path;
  return t('askScopeFile', { name: file.replace(/\.(md|markdown)$/i, '') });
}
</script>

<template>
  <div ref="root" class="scope-picker" @keydown.esc="escape" @focusout="focusout">
    <button
      ref="trigger"
      type="button"
      class="scope-trigger"
      :disabled="disabled"
      :aria-expanded="opened"
      @click="opened = !opened"
    >
      <ZzIcon name="folder" :size="13" /><span>{{ label(effective) }}</span
      ><ZzIcon name="chevron-down" :size="12" />
    </button>
    <div v-if="opened" class="scope-bar">
      <label v-for="kind in options" :key="kind" class="choice" :class="{ on: effective === kind }">
        <input
          type="radio"
          name="ask-scope"
          :value="kind"
          :checked="effective === kind"
          :disabled="disabled"
          @change="choose(kind)"
        />
        <span class="choice-text">{{ label(kind) }}</span>
      </label>

      <label class="code-toggle" :title="t('askScopeCodeHint')">
        <input
          type="checkbox"
          :checked="includeCode"
          :disabled="disabled"
          @change="emit('update:includeCode', ($event.target as HTMLInputElement).checked)"
        />
        <span>{{ t('askScopeCode') }}</span>
      </label>
    </div>
  </div>
</template>

<style scoped>
.scope-picker {
  position: relative;
  min-width: 0;
  flex: 1;
}
.scope-trigger {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-height: 28px;
  padding: 2px 7px;
  border-radius: 5px;
  color: var(--zz-text-secondary);
  font-size: var(--zz-font-xs);
}
.scope-trigger:hover:enabled {
  background: var(--zz-bg-hover);
  color: var(--zz-brand);
}
.scope-trigger span {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.scope-trigger svg {
  flex-shrink: 0;
}
.scope-bar {
  position: absolute;
  bottom: calc(100% + 12px);
  left: 0;
  z-index: 50;
  width: min(285px, calc(100vw - 70px));
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 280px;
  overflow: auto;
  padding: 7px;
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-md);
  box-shadow: var(--zz-shadow-md);
  font-size: var(--zz-font-sm);
}
.choice {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px;
  border-radius: 4px;
  color: var(--zz-text-secondary);
  cursor: pointer;
}
.choice:hover {
  background: var(--zz-bg-hover);
}
.choice.on {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}
.choice-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.code-toggle {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 4px;
  padding: 9px 7px 5px;
  border-top: 1px solid var(--zz-border-subtle);
  cursor: pointer;
}
input {
  accent-color: var(--zz-brand);
}
</style>
