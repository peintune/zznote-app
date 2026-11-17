<!--
  查找替换面板（ED-02）。

  匹配逻辑在 `useFind`（正则构建、命中统计、单次替换），这里只负责渲染与事件。
  支持正则（可开关）与大小写敏感；命中数实时统计。
-->
<script setup lang="ts">
import { computed, toRef } from 'vue';

import { useFind } from '../composables/useFind';
import { t } from '../i18n/zh-CN';
import ZzIcon from './ZzIcon.vue';

const props = defineProps<{ source: string }>();
const emit = defineEmits<{
  close: [];
  replace: [next: string];
  reveal: [offset: number];
}>();

const find = useFind(toRef(props, 'source'));

const countText = computed(() => {
  if (!find.query.value) return '';
  if (find.matcher.value.error) return t('findInvalidRegex');
  if (find.matches.value.length === 0) return t('findNoMatch');
  return t('findCount', {
    current: find.current.value + 1,
    total: find.matches.value.length,
  });
});

function goNext(): void {
  const offset = find.next();
  if (offset !== null) emit('reveal', offset);
}

function goPrev(): void {
  const offset = find.prev();
  if (offset !== null) emit('reveal', offset);
}

function replaceOne(): void {
  const next = find.replaceOne(props.source);
  if (next !== null) emit('replace', next);
}

function replaceAll(): void {
  const next = find.replaceAll(props.source);
  if (next !== null) emit('replace', next);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (event.shiftKey) goPrev();
    else goNext();
  }
}
</script>

<template>
  <div class="find" @keydown="onKeydown">
    <div class="row">
      <ZzIcon name="search" :size="13" class="icon" />
      <input
        v-model="find.query.value"
        class="input"
        :placeholder="t('findPlaceholder')"
        autofocus
      />
      <span class="count" :class="{ error: find.matcher.value.error }">{{ countText }}</span>

      <button
        class="toggle"
        :class="{ on: find.caseSensitive.value }"
        :title="t('findCaseSensitive')"
        @click="find.caseSensitive.value = !find.caseSensitive.value"
      >
        Aa
      </button>
      <button
        class="toggle"
        :class="{ on: find.useRegex.value }"
        :title="t('findRegex')"
        @click="find.useRegex.value = !find.useRegex.value"
      >
        .*
      </button>
      <button
        class="icon-button"
        :title="t('findPrev')"
        :disabled="find.matches.value.length === 0"
        @click="goPrev"
      >
        <ZzIcon name="chevron" :size="12" class="up" />
      </button>
      <button
        class="icon-button"
        :title="t('findNext')"
        :disabled="find.matches.value.length === 0"
        @click="goNext"
      >
        <ZzIcon name="chevron" :size="12" />
      </button>
      <button
        class="icon-button"
        :title="t('findReplaceToggle')"
        @click="find.showReplace.value = !find.showReplace.value"
      >
        <ZzIcon name="refresh" :size="13" />
      </button>
      <button class="icon-button" :title="t('commonClose')" @click="emit('close')">
        <ZzIcon name="close" :size="12" />
      </button>
    </div>

    <div v-if="find.showReplace.value" class="row">
      <span class="spacer" />
      <input
        v-model="find.replacement.value"
        class="input"
        :placeholder="t('findReplacePlaceholder')"
      />
      <button class="action" :disabled="find.matches.value.length === 0" @click="replaceOne">
        {{ t('findReplaceOne') }}
      </button>
      <button class="action" :disabled="find.matches.value.length === 0" @click="replaceAll">
        {{ t('findReplaceAll') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.find {
  position: absolute;
  top: var(--zz-space-2);
  right: var(--zz-space-4);
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: var(--zz-space-1);
  padding: var(--zz-space-2);
  border-radius: var(--zz-radius-md);
  background: var(--zz-bg-overlay);
  border: 1px solid var(--zz-border-default);
  box-shadow: var(--zz-shadow-md);
}

.row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.icon {
  color: var(--zz-text-tertiary);
}

.input {
  width: 180px;
  height: 24px;
  padding: 0 var(--zz-space-1);
  border: 1px solid var(--zz-border-default);
  border-radius: var(--zz-radius-sm);
  background: var(--zz-bg-canvas);
  color: var(--zz-text-primary);
  font-family: inherit;
  font-size: var(--zz-font-sm);
  outline: none;
}

.input:focus {
  border-color: var(--zz-brand);
}

.count {
  min-width: 62px;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  text-align: center;
}

.count.error {
  color: var(--zz-danger);
}

.toggle {
  width: 24px;
  height: 22px;
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.toggle.on {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

.toggle:hover {
  background: var(--zz-bg-hover);
}

.icon-button {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: var(--zz-radius-sm);
  color: var(--zz-text-secondary);
}

.icon-button:hover:not(:disabled) {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.up {
  transform: rotate(-90deg);
}

.spacer {
  width: 21px;
}

.action {
  padding: 2px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  border: 1px solid var(--zz-border-default);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-secondary);
}

.action:hover:not(:disabled) {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}
</style>
