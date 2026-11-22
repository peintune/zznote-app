<!--
  外部 AI（MCP）设置页（MCP-05）：复制配置、读写开关、不对外开放的文件夹。

  取舍：
  - 读写默认关闭。勾了但不是 Pro 时**如实说**这份配置仍是只读，而不是让用户复制出去
    才发现写不了。
  - 配置只在用户点击客户端标签时才生成（生成要看当前授权），不预先算好放着。
  - 这里不显示任何密钥：配置里只有路径、模式和排除目录。
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { McpClient } from '@zznote/shared';

import { t } from '../i18n/zh-CN';
import { friendlyError } from '../lib/error-messages';

const allowWrite = ref(false);
const exclude = ref<string[]>([]);
const pro = ref(false);
const scriptAvailable = ref(true);
const hasVault = ref(true);
const draft = ref('');
const draftError = ref('');
const saveError = ref('');

const client = ref<McpClient>('claude-code');
const built = ref<{ text: string; effective: 'read' | 'readwrite'; note: string } | null>(null);
const buildError = ref('');
const copied = ref<'idle' | 'ok' | 'failed'>('idle');
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

const clients: { id: McpClient; label: string }[] = [
  { id: 'claude-code', label: t('mcpClientClaudeCode') },
  { id: 'claude-desktop', label: t('mcpClientClaudeDesktop') },
  { id: 'cursor', label: t('mcpClientCursor') },
  { id: 'generic', label: t('mcpClientGeneric') },
];

const canBuild = computed(() => hasVault.value && scriptAvailable.value);

async function load(): Promise<void> {
  const result = await window.zz.mcp.getSettings({}).catch(() => null);
  if (!result?.ok) return;
  allowWrite.value = result.data.settings.allowWrite;
  exclude.value = result.data.settings.exclude;
  pro.value = result.data.pro;
  scriptAvailable.value = result.data.scriptAvailable;
  hasVault.value = result.data.hasVault;
  await rebuild();
}

/** 按当前设置与授权重新生成配置。设置一变就要重新生成，否则界面上的配置是过期的。 */
async function rebuild(): Promise<void> {
  built.value = null;
  buildError.value = '';
  copied.value = 'idle';
  if (!canBuild.value) return;
  const result = await window.zz.mcp.buildConfig({ client: client.value }).catch(() => null);
  if (result?.ok) built.value = result.data;
  else if (result) buildError.value = friendlyError(result.error.code, result.error.message);
}

async function save(): Promise<boolean> {
  saveError.value = '';
  // `exclude` 是 Vue 的响应式数组（Proxy），直接交给 IPC 会抛 `An object could not be cloned`
  // （UI-04 记录过同一个坑）。这里显式拷成普通数组。
  const result = await window.zz.mcp
    .saveSettings({ allowWrite: allowWrite.value, exclude: [...exclude.value] })
    .catch(() => null);
  if (!result?.ok) {
    saveError.value = result
      ? friendlyError(result.error.code, result.error.message)
      : t('mcpSaveFailed');
    await load();
    return false;
  }
  exclude.value = result.data.exclude;
  await rebuild();
  return true;
}

async function addFolder(): Promise<void> {
  const value = draft.value.trim();
  if (value === '') return;
  if (value.includes(',') || value.replace(/\\/g, '/').split('/').includes('..')) {
    draftError.value = t('mcpExcludeInvalid');
    return;
  }
  draftError.value = '';
  exclude.value = [...exclude.value, value];
  draft.value = '';
  await save();
}

async function removeFolder(folder: string): Promise<void> {
  exclude.value = exclude.value.filter((item) => item !== folder);
  await save();
}

async function pickClient(next: McpClient): Promise<void> {
  client.value = next;
  await rebuild();
}

async function copy(): Promise<void> {
  if (!built.value) return;
  if (copiedTimer) clearTimeout(copiedTimer);
  try {
    await navigator.clipboard.writeText(built.value.text);
    copied.value = 'ok';
  } catch {
    copied.value = 'failed';
  }
  copiedTimer = setTimeout(() => (copied.value = 'idle'), 2500);
}

onMounted(load);
</script>

<template>
  <section class="mcp">
    <p class="intro">{{ t('mcpIntro') }}</p>
    <p v-if="!hasVault" class="warn" role="alert">{{ t('mcpNoVault') }}</p>
    <p v-else-if="!scriptAvailable" class="warn" role="alert">{{ t('mcpNoScript') }}</p>

    <h2>{{ t('mcpWriteTitle') }}</h2>
    <label class="toggle">
      <input v-model="allowWrite" type="checkbox" @change="save" />
      <span>{{ t('mcpWriteLabel') }}</span>
    </label>
    <p class="hint">{{ t('mcpWriteHint') }}</p>
    <p v-if="allowWrite && !pro" class="warn" role="status">{{ t('mcpWriteNeedPro') }}</p>

    <h2>{{ t('mcpExcludeTitle') }}</h2>
    <p class="hint">{{ t('mcpExcludeHint') }}</p>
    <ul v-if="exclude.length > 0" class="folders">
      <li v-for="folder in exclude" :key="folder">
        <span>{{ folder }}</span>
        <button :aria-label="t('mcpExcludeRemove', { name: folder })" @click="removeFolder(folder)">
          ×
        </button>
      </li>
    </ul>
    <form class="add" @submit.prevent="addFolder">
      <input
        v-model="draft"
        :placeholder="t('mcpExcludePlaceholder')"
        :aria-label="t('mcpExcludePlaceholder')"
      />
      <button type="submit" :disabled="draft.trim() === ''">{{ t('mcpExcludeAdd') }}</button>
    </form>
    <p v-if="draftError" class="warn" role="alert">{{ draftError }}</p>
    <p v-if="saveError" class="warn" role="alert">{{ saveError }}</p>

    <h2>{{ t('mcpClientTitle') }}</h2>
    <div class="tabs" role="tablist">
      <button
        v-for="item in clients"
        :key="item.id"
        role="tab"
        :aria-selected="client === item.id"
        :class="{ active: client === item.id }"
        @click="pickClient(item.id)"
      >
        {{ item.label }}
      </button>
    </div>

    <template v-if="built">
      <p class="mode" :class="built.effective">
        {{ built.effective === 'readwrite' ? t('mcpModeReadWrite') : t('mcpModeRead') }}
      </p>
      <pre class="config" tabindex="0">{{ built.text }}</pre>
      <div class="actions">
        <button class="primary" @click="copy">
          {{ copied === 'ok' ? t('mcpCopied') : t('mcpCopy') }}
        </button>
        <span v-if="copied === 'failed'" class="warn" role="alert">{{ t('mcpCopyFailed') }}</span>
      </div>
      <p v-for="line in built.note.split('\n')" :key="line" class="hint">{{ line }}</p>
      <p class="hint">{{ t('mcpStaleNote') }}</p>
    </template>
    <p v-else-if="buildError" class="warn" role="alert">{{ buildError }}</p>
  </section>
</template>

<style scoped src="../styles/settings-mcp.css"></style>
