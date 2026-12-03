<!--
  查看器框架（PV-01）。

  职责：给定一个路径，决定用哪个查看器、加载需要的数据、处理大文件提示。
  分派逻辑在 `lib/viewers.ts`（纯函数，可单测），这里只管组装。

  为什么不在文件树里直接 if-else 分派：
  类型会持续增加（PDF/Office/EPUB…），集中在一处才不会有遗漏。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import type { IpcOutput } from '@zznote/shared';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { useViewerSave } from '../composables/useViewerSave';
import { exceedsLimit, extensionOf, formatSize, resolveViewer } from '../lib/viewers';
import { useVaultStore } from '../stores/vault';
import DocxViewer from './viewers/DocxViewer.vue';
import CsvViewer from './viewers/CsvViewer.vue';
import FallbackViewer from './viewers/FallbackViewer.vue';
import HtmlViewer from './viewers/HtmlViewer.vue';
import ImageViewer from './viewers/ImageViewer.vue';
import MediaViewer from './viewers/MediaViewer.vue';
import PdfViewer from './viewers/PdfViewer.vue';
import PptxViewer from './viewers/PptxViewer.vue';
import XlsxViewer from './viewers/XlsxViewer.vue';
import TextViewer from './viewers/TextViewer.vue';

const vault = useVaultStore();

/** 文本类查看器的编辑与保存（UI-04，见 composable 里的注释）。 */
const text = useViewerSave();

const size = ref(0);
const mtimeMs = ref(0);
const loading = ref(false);
const error = ref<string | null>(null);
/** 大文件被拦截时记住用户是否已经确认加载。 */
const sizeAccepted = ref(false);
/** docx/xlsx/pptx 的解析结果（PV-03）。 */
const doc = ref<IpcOutput<'vault.readDoc'> | null>(null);

/** 文本内容：读盘用 text.reset，编辑用 text.draft。 */
const content = computed({
  get: () => text.draft.value,
  set: (value: string) => (text.draft.value = value),
});

const viewer = computed(() => {
  const path = vault.activePath;
  return path ? resolveViewer(path) : resolveViewer('');
});

const extension = computed(() => extensionOf(vault.activePath ?? ''));
const isOffice = computed(() => ['.docx', '.xlsx'].includes(extension.value));
const isPresentation = computed(() => ['.pptx', '.ppt'].includes(extension.value));

/** 需要读文本的查看器。 */
const needsText = computed(() =>
  ['markdown', 'text', 'code', 'csv', 'html'].includes(viewer.value.kind),
);

const blockedBySize = computed(
  () => needsText.value && exceedsLimit(vault.activePath ?? '', size.value) && !sizeAccepted.value,
);

let loadRevision = 0;

async function load(): Promise<void> {
  const revision = ++loadRevision;
  const path = vault.activePath;
  error.value = null;
  text.reset('', null);
  doc.value = null;
  size.value = 0;
  mtimeMs.value = 0;
  sizeAccepted.value = false;
  loading.value = Boolean(path);
  if (!path) return;
  try {
    // 先用 listFiles 拿大小与时间：大文件要先提示再决定是否读内容。
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const listing = await unwrap(window.zz.vault.listFiles({ relPath: parent || undefined }));
    if (revision !== loadRevision) return;
    const entry = listing.entries.find((item) => item.path === path);
    size.value = entry?.size ?? 0;
    mtimeMs.value = entry?.mtimeMs ?? 0;

    if (needsText.value) {
      const data = await unwrap(window.zz.vault.readFile({ relPath: path }));
      if (revision !== loadRevision) return;
      // 版本一起存下来，保存时用它做冲突检测（外部改过就提示，不静默覆盖）。
      text.reset(data.content, data.version);
    } else if (isOffice.value) {
      const result = await unwrap(window.zz.vault.readDoc({ relPath: path }));
      if (revision === loadRevision) doc.value = result;
    }
  } catch (caught) {
    if (revision === loadRevision) error.value = errorText(caught);
  } finally {
    if (revision === loadRevision) loading.value = false;
  }
}

watch(() => vault.activePath, load, { immediate: true });

/** Cmd/Ctrl+S 保存文本类文件（UI-04）。 */
async function onKeydown(event: KeyboardEvent): Promise<void> {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
  if (!text.dirty.value) return;
  event.preventDefault();
  await save();
}

async function save(): Promise<void> {
  const path = vault.activePath;
  if (!path || !text.dirty.value) return;
  const ok = await text.save(path);
  if (ok) vault.setDirty(path, false);
}

defineExpose({ save });

// 编辑后立刻反映到标签的「未保存」圆点。
watch(
  () => text.dirty.value,
  (value) => {
    const path = vault.activePath;
    if (path) vault.setDirty(path, value);
  },
);

function acceptSize(): void {
  sizeAccepted.value = true;
}
</script>

<template>
  <div class="viewer" @keydown="onKeydown">
    <p v-if="error" class="state error">
      {{ error }}
    </p>
    <p v-else-if="loading" class="state">
      {{ t('editorLoading') }}
    </p>

    <!-- 大文件先提示（手册 05：超过 50MB 先提示再打开） -->
    <div v-else-if="blockedBySize" class="state">
      <p>{{ t('viewerTooLarge', { size: formatSize(size) }) }}</p>
      <button class="open-anyway" @click="acceptSize">
        {{ t('viewerOpenAnyway') }}
      </button>
    </div>

    <template v-else-if="vault.activePath">
      <TextViewer
        v-if="viewer.kind === 'text' || viewer.kind === 'code'"
        :content="content"
        :editable="viewer.canEdit"
        :rel-path="vault.activePath"
        @update:content="(value: string) => (content = value)"
      />

      <!-- HTML 走沙箱预览（PV-02）：清洗 + 资源改写 + CSP + sandbox="" -->
      <HtmlViewer
        v-else-if="viewer.kind === 'html'"
        :rel-path="vault.activePath"
        :content="content"
        :editable="viewer.canEdit"
        @update:content="(value: string) => (content = value)"
      />

      <CsvViewer
        v-else-if="viewer.kind === 'csv'"
        :content="content"
        :rel-path="vault.activePath"
      />

      <ImageViewer v-else-if="viewer.kind === 'image'" :rel-path="vault.activePath" />

      <MediaViewer
        v-else-if="viewer.kind === 'audio' || viewer.kind === 'video'"
        :rel-path="vault.activePath"
        :kind="viewer.kind"
      />

      <PdfViewer v-else-if="viewer.kind === 'pdf'" :rel-path="vault.activePath" />

      <!-- Office：主进程解析后按类型渲染 -->
      <DocxViewer
        v-else-if="viewer.kind === 'office' && doc?.kind === 'docx' && doc.paragraphs"
        :document="{ paragraphs: doc.paragraphs, warnings: doc.warnings }"
      />
      <XlsxViewer
        v-else-if="viewer.kind === 'office' && doc?.kind === 'xlsx' && doc.sheets"
        :sheets="doc.sheets"
      />
      <PptxViewer v-else-if="isPresentation" :key="vault.activePath" :rel-path="vault.activePath" />

      <!-- 其余（含解析失败的 Office）走兜底信息卡 -->
      <FallbackViewer v-else :rel-path="vault.activePath" :size="size" :mtime-ms="mtimeMs" />
    </template>

    <p v-else class="state">
      {{ t('editorEmptyTitle') }}
    </p>
  </div>
</template>

<style scoped>
.viewer {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--zz-bg-surface);
  overflow: hidden;
}

.state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--zz-space-3);
  margin: 0;
  padding: var(--zz-space-6);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-tertiary);
  text-align: center;
}

.state.error {
  color: var(--zz-danger);
}

.open-anyway {
  padding: 4px var(--zz-space-3);
  border-radius: var(--zz-radius-md);
  border: 1px solid var(--zz-border-default);
  font-size: var(--zz-font-sm);
  color: var(--zz-text-secondary);
}

.open-anyway:hover {
  background: var(--zz-bg-hover);
  color: var(--zz-text-primary);
}
</style>
