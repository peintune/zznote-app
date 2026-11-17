<!--
  导出对话框（EXP-01）。

  三种格式：Markdown zip / HTML / PDF。选完点「导出」会弹保存对话框。

  没做成「一键导出到下载目录」：笔记导出的典型场景是「把这个笔记发给别人」，
  用户几乎总想选位置和文件名。多一次系统对话框，少一次「文件去哪了」。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { formatSize } from '../lib/viewers';
import { useAccountStore } from '../stores/account';
import { useVaultStore } from '../stores/vault';
import ZzIcon from './ZzIcon.vue';
// 样式外置（见 styles/export-dialog.css 顶部说明）。
import '../styles/export-dialog.css';

const props = defineProps<{ paths: string[] }>();
const emit = defineEmits<{ close: [] }>();

const vault = useVaultStore();
const account = useAccountStore();

type Format = 'markdown-zip' | 'html' | 'pdf' | 'docx';

const format = ref<Format>('markdown-zip');
const convertWikiLinks = ref(true);
const inlineImages = ref(true);
const busy = ref(false);
const error = ref<string | null>(null);
const done = ref<{ fileName: string; appsaved: string; bytes: number } | null>(null);

/** 目标笔记数量与标题。 */
const count = computed(() => props.paths.length);
const firstTitle = computed(() => {
  const path = props.paths[0] ?? '';
  return (path.split('/').pop() ?? '').replace(/\.(md|markdown)$/i, '');
});

const FORMATS: {
  key: Format;
  label: string;
  hint: string;
  ext: string;
  filter: string[];
  /** 是否 Pro 专属（PLT-03）。 */
  pro?: boolean;
}[] = [
  {
    key: 'markdown-zip',
    label: 'Markdown + 附件（zip）',
    hint: '原样保留，用别的编辑器也能打开；附件一并打包。',
    ext: 'zip',
    filter: ['zip'],
  },
  {
    key: 'html',
    label: '网页（HTML）',
    hint: '单文件，样式内联，图片可内联成 base64；双击即看。',
    ext: 'html',
    filter: ['html'],
  },
  {
    key: 'pdf',
    label: 'PDF',
    hint: 'A4、带页码；文字可选中可搜索（不是截图）。',
    ext: 'pdf',
    filter: ['pdf'],
  },
  {
    key: 'docx',
    label: 'Word（.docx）',
    hint: '标题、列表、表格、图片、代码块都会保留；交给 Word 打开后可继续编辑。',
    ext: 'docx',
    filter: ['docx'],
    // PLT-03：Word 导出是 Pro 功能（手册 06 的格式表）。
    pro: true,
  },
];

const picked = computed(() => FORMATS.find((item) => item.key === format.value) ?? FORMATS[0]!);

/**
 * 是否走批量通道（EXP-02）。
 *
 * 批量导出的语义是「产出多个文件」，所以只对多篇生效。单篇仍走 `export.run`：
 * 那条路能把结果以 base64 返回、由界面触发下载，交互更直接。
 */
const isBatch = computed(() => count.value > 1);

/** 默认文件名：单篇用笔记名，多篇用日期。 */
const defaultName = computed(() => {
  const stamp = new Date().toISOString().slice(0, 10);
  const base = count.value === 1 ? firstTitle.value : `笔记导出-${stamp}`;
  return `${base}.${picked.value.ext}`;
});

// 换格式时清掉上一轮的结果，避免「已经导出过」的错觉。
watch(format, () => {
  done.value = null;
  error.value = null;
});

async function run(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  done.value = null;

  try {
    // 批量导出：选**目录**而不是文件（会产出多个文件）。
    if (isBatch.value) {
      const dir = await unwrap(window.zz.app.pickDirectory({ title: t('exportPickDir') }));
      if (!dir.path) {
        busy.value = false;
        return;
      }

      const batch = await unwrap(
        window.zz.export.batch({
          format: format.value,
          paths: props.paths,
          targetDir: dir.path,
          convertWikiLinks: convertWikiLinks.value,
          inlineImages: inlineImages.value,
        }),
      );

      done.value = {
        fileName: t('exportBatchDone', {
          ok: batch.wrote.length,
          failed: batch.failed.length,
        }),
        appsaved: dir.path,
        bytes: batch.wrote.reduce((sum, item) => sum + item.bytes, 0),
      };
      if (batch.failed.length > 0) {
        error.value = batch.failed
          .slice(0, 5)
          .map((item) => `${item.path}：${item.error}`)
          .join('\n');
      }
      return;
    }

    // 先让用户选保存位置，再执行：大文档渲染 PDF 要几秒，
    // 反过来的话用户等完才被问「存哪」，体验很差。
    const pickedPath = await unwrap(
      window.zz.app.pickSavePath({
        title: t('exportSaveTitle'),
        defaultName: defaultName.value,
        filters: [{ name: picked.value.label, extensions: picked.value.filter }],
      }),
    );

    if (!pickedPath.path) {
      busy.value = false;
      return;
    }

    const result = await unwrap(
      window.zz.export.run({
        format: format.value,
        paths: props.paths,
        convertWikiLinks: convertWikiLinks.value,
        inlineImages: inlineImages.value,
        savePath: pickedPath.path,
      }),
    );

    done.value = {
      fileName: result.fileName,
      appsaved: result.savedPath ?? '',
      bytes: result.bytes,
    };
  } catch (caught) {
    error.value = errorText(caught);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="backdrop" @mousedown.self="emit('close')">
    <div class="dialog">
      <header>
        <h2>{{ t('exportTitle') }}</h2>
        <p class="subtitle">
          {{ count === 1 ? firstTitle : t('exportMulti', { count }) }}
        </p>
        <button class="close" @click="emit('close')">
          <ZzIcon name="close" :size="14" />
        </button>
      </header>

      <div class="body">
        <button
          v-for="item in FORMATS"
          :key="item.key"
          class="option"
          :class="{ active: format === item.key, locked: item.pro && !account.isPro.value }"
          :disabled="item.pro === true && !account.isPro.value"
          @click="format = item.key"
        >
          <span class="option-label">
            {{ item.label }}
            <span v-if="item.pro && !account.isPro.value" class="pro-tag">Pro</span>
          </span>
          <span class="option-hint">{{ item.hint }}</span>
        </button>

        <label class="check">
          <input v-model="convertWikiLinks" type="checkbox" />
          {{ t('exportConvertLinks') }}
        </label>

        <label v-if="format === 'html'" class="check">
          <input v-model="inlineImages" type="checkbox" />
          {{ t('exportInlineImages') }}
        </label>

        <p v-if="vault.anyDirty" class="warning">
          {{ t('exportDirtyWarning') }}
        </p>

        <p v-if="error" class="error">
          {{ error }}
        </p>
        <p v-else-if="done" class="success">
          {{ t('exportDone', { name: done.fileName, size: formatSize(done.bytes) }) }}
          <span class="path">{{ done.appsaved }}</span>
        </p>
      </div>

      <footer>
        <button class="ghost" @click="emit('close')">
          {{ done ? t('importClose') : t('commonCancel') }}
        </button>
        <button v-if="!done" class="primary" :disabled="busy" @click="run">
          {{ busy ? t('exportRunning') : t('exportRun') }}
        </button>
      </footer>
    </div>
  </div>
</template>
