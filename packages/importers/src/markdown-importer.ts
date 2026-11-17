/**
 * Markdown 目录导入器（IMP-01 的参考实现，同时是 IMP-02 的 `markdown` 导入器雏形）。
 *
 * 手册 06 的 `markdown` 来源：Markdown 文件夹、Obsidian 库、Typora、Logseq。
 * 本卡交付**框架级实现**：原样复制 `.md`、附件跟着复制、保留目录结构。
 *
 * 刻意不做的事（留给 IMP-02）：
 * - 识别 Obsidian 的 `attachmentFolderPath` 配置；
 * - `[[链接]]` 的改写（原样复制时本来就不需要改）；
 * - HTML/docx/pdf 的格式转换。
 *
 * 本导入器存在的意义是**证明框架能跑通**：一个真实的、有意义的来源，
 * 覆盖 scan → plan → run → report 全链路，而不是只交付一堆接口定义。
 */

import { executeImport } from './engine';
import { LIMITS, checkBatchLimits, splitPath } from './safety';
import { walkSource } from './directory-source';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';

/** 视为附件（原样复制）的扩展名。 */
const ATTACHMENT_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'pdf',
  'mp3',
  'm4a',
  'wav',
  'ogg',
  'flac',
  'mp4',
  'webm',
  'mov',
  'zip',
  'canvas',
  'excalidraw',
]);

/** Markdown 扩展名。 */
const NOTE_EXT = new Set(['md', 'markdown']);

export const markdownImporter: Importer = {
  id: 'markdown',
  label: 'Markdown 文件夹',
  description:
    'Obsidian / Typora / Logseq 笔记库，或任意 Markdown 文件夹。原样复制，保留目录结构。',
  accepts: { dirs: true, extensions: ['md', 'markdown'] },
  pro: false,

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    const { files, warnings } = await walkSource(ctx.source);

    // 防 zip 炸弹（手册 06）：文件数、总大小、单文件、路径合法性。
    const batch = checkBatchLimits(files.map((file) => ({ path: file.path, size: file.size })));
    if (!batch.ok) {
      throw new Error(`导入被拒绝：${batch.reason}`);
    }

    const items: PlanItem[] = [];
    const localWarnings = [...warnings];

    for (const file of files) {
      const { ext } = splitPath(file.path);
      const extension = ext.replace(/^\./, '').toLowerCase();

      const isNote = NOTE_EXT.has(extension);
      const isAttachment = ATTACHMENT_EXT.has(extension);

      if (!isNote && !isAttachment) {
        localWarnings.push(`${file.path}：不支持的扩展名（${ext || '无'}），已跳过`);
        continue;
      }

      // `.obsidian` 等配置目录在 walkSource 里已跳过；这里再挡一次隐藏文件。
      if (file.path.split('/').some((part) => part.startsWith('.'))) {
        localWarnings.push(`${file.path}：隐藏文件，已跳过`);
        continue;
      }

      if (file.size === 0) {
        localWarnings.push(`${file.path}：空文件，已跳过`);
        continue;
      }

      if (file.size > LIMITS.maxFileBytes) {
        localWarnings.push(`${file.path}：超过 200MB，已跳过`);
        continue;
      }

      const targetPath = joinTarget(ctx.targetDir, file.path);
      const exists = await ctx.target.exists(targetPath);

      items.push({
        source: file.path,
        targetPath,
        kind: isNote ? 'note' : 'attachment',
        size: file.size,
        ...(exists ? { conflict: 'exists' as const } : {}),
      });
    }

    return buildPlan('markdown', ctx.targetDir, items, localWarnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    // 复用引擎的通用执行逻辑：本导入器没有额外的写入语义。
    yield* executeImport(markdownImporter, plan, ctx);
  },
};

/** 拼目标路径：目标目录 + 源的相对路径。 */
function joinTarget(targetDir: string, sourceRelPath: string): string {
  const normalized = sourceRelPath.replace(/\\/g, '/');
  return targetDir === '' ? normalized : `${targetDir}/${normalized}`;
}

/** 组装计划并统计。 */
export function buildPlan(
  importerId: string,
  targetDir: string,
  items: PlanItem[],
  warnings: string[],
): ImportPlan {
  let notes = 0;
  let attachments = 0;
  let bytes = 0;
  let conflicts = 0;

  for (const item of items) {
    if (item.kind === 'note') notes += 1;
    else attachments += 1;
    bytes += item.size;
    if (item.conflict) conflicts += 1;
  }

  return {
    importerId,
    targetDir,
    items,
    warnings,
    stats: { notes, attachments, bytes, conflicts },
  };
}
