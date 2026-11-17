<!--
  属性编辑表单（ED-05）。

  从 `AppPanel.vue` 抽出来：面板本身已经有四个页签的分支，加上编辑表单就超过
  300 行上限（Vue 组件硬性规则）。这里只管「把属性摊平成输入框 → 存回 YAML」，
  保存链路（`vault.writeFile` + 冲突检测）也放在这里，因为它只服务这一个表单。
-->
<script setup lang="ts">
import { ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { plainVersion } from '../lib/ipc-payload';

const props = defineProps<{
  relPath: string;
  /** 当前 frontmatter 的解析结果，用于生成初始草稿。 */
  data: Record<string, unknown>;
}>();

const emit = defineEmits<{ saved: []; cancel: [] }>();

/** 草稿：字段名 → 输入框里的字符串。 */
const draft = ref<Record<string, string>>(initialDraft());
const saving = ref(false);
const error = ref<string | null>(null);

function initialDraft(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(props.data)) {
    // `position` 是编辑器同步产物，不是用户字段。
    if (key === 'position') continue;
    out[key] = Array.isArray(value) ? value.join(', ') : String(value ?? '');
  }
  return out;
}

function addField(): void {
  let name = '新字段';
  let index = 1;
  while (name in draft.value) {
    name = `新字段${index}`;
    index += 1;
  }
  draft.value[name] = '';
}

function removeField(key: string): void {
  delete draft.value[key];
}

async function save(): Promise<void> {
  saving.value = true;
  error.value = null;
  try {
    // 重新读一遍：从打开表单到现在，编辑器可能已经保存过（或外部改过）。
    const fresh = await unwrap(window.zz.vault.readFile({ relPath: props.relPath }));
    let yamlText = fresh.frontmatter.yamlText;
    const { replaceYamlField } = await import('./props-yaml');
    for (const [key, value] of Object.entries(draft.value)) {
      yamlText = replaceYamlField(yamlText, key, value);
    }
    const head = yamlText.trim() === '' ? '' : `---\n${yamlText.replace(/\n?$/, '\n')}---\n`;
    await unwrap(
      window.zz.vault.writeFile({
        relPath: props.relPath,
        content: `${head}${fresh.frontmatter.body}`,
        // fresh 来自 IPC 反序列化的普通对象，但写在 reactive 作用域里，
        // 统一走 plainVersion 免得日后被改成 ref 时又踩 Proxy 的坑。
        expected: plainVersion(fresh.version),
        force: false,
      }),
    );
    emit('saved');
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="props-edit">
    <div v-for="(value, key) in draft" :key="key" class="edit-row">
      <input class="k" :value="key" :aria-label="t('panelPropsKey')" readonly />
      <input
        v-model="draft[key]"
        class="v"
        :placeholder="t('panelPropsValue')"
        :aria-label="t('panelPropsValue')"
      />
      <button class="mini" :title="t('panelPropsCancel')" @click="removeField(String(key))">
        ×
      </button>
    </div>

    <p v-if="error" class="error">
      {{ error }}
    </p>

    <button class="action" @click="addField">+ {{ t('panelPropsAdd') }}</button>
    <div class="actions">
      <button class="action primary" :disabled="saving" @click="save">
        {{ t('panelPropsSave') }}
      </button>
      <button class="action" :disabled="saving" @click="emit('cancel')">
        {{ t('panelPropsCancel') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.props-edit {
  display: flex;
  flex-direction: column;
}

.edit-row {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 0 var(--zz-space-2) 4px;
}

.edit-row .k {
  width: 40%;
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
  background: transparent;
  border: 1px solid var(--zz-border-subtle);
  border-radius: var(--zz-radius-sm);
  padding: 3px 4px;
}

.edit-row .v {
  flex: 1;
  min-width: 0;
  font-size: var(--zz-font-sm);
  background: var(--zz-bg-app);
  border: 1px solid var(--zz-border-subtle);
  border-radius: var(--zz-radius-sm);
  padding: 3px 4px;
  color: var(--zz-text-primary);
}

.mini {
  padding: 0 4px;
  color: var(--zz-text-tertiary);
  font-size: var(--zz-font-md);
}

.action {
  margin: var(--zz-space-2) var(--zz-space-2) 0;
  padding: 4px var(--zz-space-2);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
  border: 1px solid var(--zz-border-subtle);
  border-radius: var(--zz-radius-sm);
}

.action:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}

.action.primary {
  color: var(--zz-brand);
  border-color: var(--zz-brand);
}

.actions {
  display: flex;
  gap: var(--zz-space-2);
}

.error {
  margin: var(--zz-space-2);
  font-size: var(--zz-font-sm);
  color: var(--zz-danger, #d03050);
}
</style>
