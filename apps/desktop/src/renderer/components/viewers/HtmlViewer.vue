<!--
  HTML 查看器（PV-02）。

  安全模型（手册 05）：
  1. 文件内容先过 DOMPurify（去 script、事件属性、form 等）；
  2. 资源路径改写 + 注入 CSP（`packages/preview` 的纯逻辑层）；
  3. 渲染到 `sandbox=""` 的 iframe——空 sandbox 意味着脚本、表单、弹窗、同源访问全部禁用。

  远程资源默认拦截，顶部提示「已阻止 N 项远程内容 · 加载」，点了才放行。
  放行是**本次会话内、对当前文件**生效（组件内状态，不写盘）。
-->
<script setup lang="ts">
import { SANITIZE_CONFIG, buildSafeDocument } from '@zznote/preview';
import DOMPurify from 'dompurify';
import { computed, ref, watch } from 'vue';

import { t } from '../../i18n/zh-CN';

const props = defineProps<{
  /** HTML 文件在笔记库内的相对路径。 */
  relPath: string;
  /** 文件原文。 */
  content: string;
  editable: boolean;
}>();

const emit = defineEmits<{ 'update:content': [value: string] }>();

const view = ref<'preview' | 'source'>('preview');
/** 是否放行远程资源（仅本文件、本次会话）。 */
const allowRemote = ref(false);

/** HTML 所在目录，作为资源解析的基准。 */
const baseDir = computed(() => {
  const index = props.relPath.lastIndexOf('/');
  return index < 0 ? '' : props.relPath.slice(0, index);
});

/**
 * 清洗 + 改写 + 注入 CSP，得到 iframe 的 srcdoc。
 *
 * 三步顺序不能换：
 * - 先清洗：否则改写正则会碰到被移除标签的残余属性；
 * - 再改写：此时文档结构已经安全；
 * - 最后注入 CSP：避免 meta 被清洗器的白名单挡掉（我们显式放行了 meta）。
 */
const built = computed(() => {
  const cleaned = DOMPurify.sanitize(props.content, {
    ...SANITIZE_CONFIG,
    ADD_TAGS: [...SANITIZE_CONFIG.ADD_TAGS, 'meta'],
  }) as unknown as string;

  return buildSafeDocument(cleaned, {
    baseDir: baseDir.value,
    allowRemote: allowRemote.value,
  });
});

function onInput(event: Event): void {
  emit('update:content', (event.target as HTMLTextAreaElement).value);
}

/** 换文件时重置放行状态：A 文件的放行不该影响 B 文件。 */
watch(
  () => props.relPath,
  () => {
    allowRemote.value = false;
  },
);
</script>

<template>
  <div class="html-viewer">
    <div class="toolbar">
      <button :class="{ active: view === 'preview' }" @click="view = 'preview'">
        {{ t('viewerPreview') }}
      </button>
      <button :class="{ active: view === 'source' }" @click="view = 'source'">
        {{ t('viewerSource') }}
      </button>

      <p v-if="built.blockedRemote > 0 && !allowRemote" class="notice">
        {{ t('htmlBlockedRemote', { count: built.blockedRemote }) }}
        <button class="link" @click="allowRemote = true">
          {{ t('htmlAllowRemote') }}
        </button>
      </p>
      <p v-else-if="allowRemote" class="notice allowed">
        {{ t('htmlRemoteAllowed') }}
        <button class="link" @click="allowRemote = false">
          {{ t('htmlBlockRemote') }}
        </button>
      </p>

      <span class="spacer" />
      <span class="shield">{{ t('htmlSandboxed') }}</span>
    </div>

    <textarea
      v-if="view === 'source'"
      class="source resize-none"
      spellcheck="false"
      :readonly="!editable"
      :value="content"
      @input="onInput"
    />

    <!--
      `sandbox=""`（空值）是最严格的模式：脚本、表单、弹窗、同源访问全部禁止。
      不加 allow-scripts，也不加 allow-same-origin。
    -->
    <iframe v-else class="frame" sandbox="" referrerpolicy="no-referrer" :srcdoc="built.html" />
  </div>
</template>

<style scoped>
.html-viewer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-surface);
}

.toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: var(--zz-space-1);
  padding: var(--zz-space-2) var(--zz-space-3);
  border-bottom: 1px solid var(--zz-border-subtle);
}

.toolbar > button {
  padding: 2px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.toolbar > button.active {
  background: var(--zz-bg-selected);
  color: var(--zz-brand);
}

.notice {
  display: flex;
  align-items: center;
  gap: var(--zz-space-1);
  margin: 0 0 0 var(--zz-space-3);
  padding: 1px var(--zz-space-2);
  border-radius: var(--zz-radius-sm);
  background: rgba(255, 197, 61, 0.16);
  font-size: var(--zz-font-xs);
  color: var(--zz-warning);
}

.notice.allowed {
  background: rgba(56, 158, 13, 0.12);
  color: var(--zz-success);
}

.link {
  padding: 0;
  font-size: var(--zz-font-xs);
  color: var(--zz-brand);
  text-decoration: underline;
}

.spacer {
  flex: 1;
}

.shield {
  font-size: var(--zz-font-xs);
  color: var(--zz-text-tertiary);
}

.source {
  flex: 1;
  min-height: 0;
  padding: var(--zz-space-4) var(--zz-space-5);
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--zz-text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--zz-font-sm);
  line-height: 1.7;
  tab-size: 2;
}

.frame {
  flex: 1;
  min-height: 0;
  width: 100%;
  border: none;
  background: #fff;
}
</style>
