/**
 * 导入向导的状态与流程（IMP-01）。
 *
 * 四步：选来源 → 选目标 → 预览计划 → 执行与报告。
 * 状态集中在这里，组件只负责渲染——这样「第二步该不该能点下一步」
 * 这类判断可以单测，而不是散在模板的 v-if 里。
 */

import { computed, ref, type ComputedRef, type Ref } from 'vue';

import { t } from '../i18n/zh-CN';
import { errorText, unwrap } from '../lib/ipc';
import { useTreeStore } from '../stores/tree';
import { useVaultStore } from '../stores/vault';

export type WizardStep = 'source' | 'target' | 'preview' | 'running' | 'report';

/** 导入器（IPC 序列化后的形状）。 */
export interface ImporterInfo {
  id: string;
  label: string;
  description: string;
  acceptsDirs: boolean;
  acceptsUrl: boolean;
  extensions: string[];
  pro: boolean;
}

/** 计划（与 IPC 契约一致的子集，界面用得到的字段）。 */
export interface PlanItemView {
  source: string;
  targetPath: string;
  kind: 'note' | 'attachment';
  conflict?: 'exists';
  size: number;
}

export interface PlanView {
  importerId: string;
  targetDir: string;
  items: PlanItemView[];
  warnings: string[];
  stats: { notes: number; attachments: number; bytes: number; conflicts: number };
}

/** 报告（IPC 契约的子集）。 */
export interface ReportView {
  importerId: string;
  targetDir: string;
  startedAt: number;
  finishedAt: number;
  cancelled: boolean;
  results: {
    source: string;
    targetPath: string;
    status: 'ok' | 'skipped' | 'renamed' | 'overwritten' | 'failed';
    error?: string;
  }[];
  warnings: string[];
  stats: { ok: number; skipped: number; failed: number; bytes: number };
}

export interface ImportWizardApi {
  step: Ref<WizardStep>;
  importers: Ref<ImporterInfo[]>;
  importerId: Ref<string>;
  sourceDir: Ref<string>;
  targetDir: Ref<string>;
  onConflict: Ref<'skip' | 'rename' | 'overwrite'>;
  plan: Ref<PlanView | null>;
  report: Ref<ReportView | null>;
  busy: Ref<boolean>;
  error: Ref<string | null>;
  current: ComputedRef<ImporterInfo | null>;
  canNext: ComputedRef<boolean>;
  load: () => Promise<void>;
  pickSource: () => Promise<void>;
  next: () => Promise<void>;
  back: () => void;
  run: () => Promise<void>;
  close: () => void;
  exportReport: () => void;
}

export function useImportWizard(): ImportWizardApi {
  const vault = useVaultStore();
  const tree = useTreeStore();

  const step = ref<WizardStep>('source');
  const importers = ref<ImporterInfo[]>([]);
  const importerId = ref('');
  const sourceDir = ref('');
  const targetDir = ref('');
  const onConflict = ref<'skip' | 'rename' | 'overwrite'>('rename');
  const plan = ref<PlanView | null>(null);
  const report = ref<ReportView | null>(null);
  const busy = ref(false);
  const error = ref<string | null>(null);

  const current = computed(
    () => importers.value.find((item) => item.id === importerId.value) ?? null,
  );

  const canNext = computed(() => {
    if (step.value === 'source') return importerId.value !== '' && sourceDir.value !== '';
    if (step.value === 'target') return targetDir.value.trim() !== '';
    return true;
  });

  /** 拉导入器清单。打开向导时调一次。 */
  async function load(): Promise<void> {
    error.value = null;
    try {
      const data = await unwrap(window.zz.import.list({}));
      importers.value = data.importers;
      if (importerId.value === '' && data.importers[0]) {
        importerId.value = data.importers[0].id;
      }
    } catch (caught) {
      error.value = errorText(caught);
    }
  }

  /** 弹目录选择。选完给出建议的目标目录。 */
  async function pickSource(): Promise<void> {
    const picked = await unwrap(window.zz.app.pickDirectory({ title: t('importPickSource') }));
    if (!picked.path) return;

    sourceDir.value = picked.path;
    // 建议目标目录：`导入/<导入器>-<日期>`（手册 06）。
    if (targetDir.value === '') {
      const stamp = new Date().toISOString().slice(0, 10);
      targetDir.value = `导入/${importerId.value}-${stamp}`;
    }
  }

  /** 进入下一步。从 target 进入 preview 时先 scan。 */
  async function next(): Promise<void> {
    if (!canNext.value || busy.value) return;
    error.value = null;

    if (step.value === 'source') {
      step.value = 'target';
      return;
    }

    if (step.value === 'target') {
      busy.value = true;
      try {
        plan.value = (await unwrap(
          window.zz.import.scan({
            importerId: importerId.value,
            sourceDir: sourceDir.value,
            targetDir: targetDir.value.trim(),
            onConflict: onConflict.value,
          }),
        )) as PlanView;
        step.value = 'preview';
      } catch (caught) {
        error.value = errorText(caught);
      } finally {
        busy.value = false;
      }
    }
  }

  function back(): void {
    if (step.value === 'preview') step.value = 'target';
    else if (step.value === 'target') step.value = 'source';
  }

  /** 真正执行。 */
  async function run(): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    step.value = 'running';

    try {
      const data = await unwrap(
        window.zz.import.run({
          importerId: importerId.value,
          sourceDir: sourceDir.value,
          targetDir: targetDir.value.trim(),
          onConflict: onConflict.value,
        }),
      );
      report.value = data.report as ReportView;
      step.value = 'report';

      // 导入会新增目录与文件，刷新文件树让用户立刻看到。
      await tree.load('', true);
    } catch (caught) {
      error.value = errorText(caught);
      step.value = 'preview';
    } finally {
      busy.value = false;
    }
  }

  /** 关闭向导：重置到初始状态，避免下次打开看到上次的报告。 */
  function close(): void {
    step.value = 'source';
    sourceDir.value = '';
    targetDir.value = '';
    plan.value = null;
    report.value = null;
    error.value = null;
    onConflict.value = 'rename';
  }

  /**
   * 导出报告为 Markdown（手册 06：「报告可以导出成 Markdown 文件」）。
   *
   * 直接走 `<a download>` 触发浏览器下载：报告是**用户主动要的文件**，
   * 没必要为它新增一条写笔记库的 IPC。
   */
  function exportReport(): void {
    if (!report.value) return;
    const text = renderReportMarkdown(report.value, vault.current?.name ?? '');
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `导入报告-${new Date().toISOString().slice(0, 10)}.md`;
    anchor.click();
    // 立刻 revoke 会让下载在部分平台上失败，延迟回收。
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return {
    step,
    importers,
    importerId,
    sourceDir,
    targetDir,
    onConflict,
    plan,
    report,
    busy,
    error,
    current,
    canNext,
    load,
    pickSource,
    next,
    back,
    run,
    close,
    exportReport,
  };
}

/** 把报告渲染成 Markdown。 */
export function renderReportMarkdown(report: ReportView, vaultName: string): string {
  const duration = Math.max(0, report.finishedAt - report.startedAt);
  const lines: string[] = [
    '# 导入报告',
    '',
    `- 导入器：${report.importerId}`,
    `- 目标目录：${report.targetDir}`,
    `- 笔记库：${vaultName || '（未命名）'}`,
    `- 耗时：${(duration / 1000).toFixed(1)} 秒`,
    `- 结果：成功 ${report.stats.ok}，跳过 ${report.stats.skipped}，失败 ${report.stats.failed}`,
  ];

  if (report.cancelled) {
    lines.push('', '> 导入被取消。已写入的文件保留在笔记库中。');
  }

  lines.push('', '## 明细', '', '| 结果 | 源 | 目标 |', '|---|---|---|');
  for (const item of report.results) {
    const status = STATUS_LABEL[item.status] ?? item.status;
    lines.push(`| ${status} | ${escapeCell(item.source)} | ${escapeCell(item.targetPath)} |`);
  }

  if (report.warnings.length > 0) {
    lines.push('', '## 警告', '');
    for (const warning of report.warnings) lines.push(`- ${warning}`);
  }

  return `${lines.join('\n')}\n`;
}

const STATUS_LABEL: Record<string, string> = {
  ok: '成功',
  skipped: '跳过',
  renamed: '已重命名',
  overwritten: '已覆盖',
  failed: '失败',
};

/** 表格单元格转义：`|` 会破坏表结构。 */
function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|');
}
