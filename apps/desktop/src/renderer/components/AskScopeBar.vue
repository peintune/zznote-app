<!--
  问笔记的范围选择（AI-12）。

  三选一：整个笔记库 / 当前文件夹 / 当前这一篇。「当前」指提问时正打开着的那篇笔记，
  所以这一条只在有笔记打开时才出现可选项。

  默认「整个笔记库」，并且**默认只在文档类里找**：含代码的库里命中的会是变量名而不是笔记。
  需要找代码时勾「也搜代码和网页」。
-->
<script setup lang="ts">
import { computed } from 'vue';

import { availableScopes, folderOf, type ScopeKind } from '../lib/ask-scope';
import { t } from '../i18n/zh-CN';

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
  <div class="scope-bar">
    <label v-for="kind in options" :key="kind" class="choice" :class="{ on: effective === kind }">
      <input
        type="radio"
        name="ask-scope"
        :value="kind"
        :checked="effective === kind"
        :disabled="disabled"
        @change="emit('update:scope', kind)"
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
</template>

<style scoped>
.scope-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--zz-space-1) var(--zz-space-2);
  padding: 0 var(--zz-space-4) var(--zz-space-2);
  font-size: var(--zz-font-xs);
}

.choice {
  display: inline-flex;
  align-items: center;
  max-width: 220px;
  padding: 2px var(--zz-space-2);
  border: 1px solid var(--zz-border-default);
  border-radius: 999px;
  color: var(--zz-text-secondary);
  cursor: pointer;
}

.choice.on {
  border-color: var(--zz-accent, var(--zz-border-strong));
  background: var(--zz-bg-selected);
  color: var(--zz-text-primary);
}

/* 真正的单选框收起来，用整个胶囊当点击区，键盘焦点仍然可见。 */
.choice input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.choice:focus-within {
  outline: 2px solid var(--zz-border-strong);
}

.choice-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.code-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  color: var(--zz-text-tertiary);
  cursor: pointer;
}
</style>
