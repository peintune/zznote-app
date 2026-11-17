/**
 * Notion「Markdown & CSV」导出导入器（IMP-04）。
 *
 * 格式处理在 `notion-format.ts`（纯函数，可单测）；本文件接进 IMP-01 框架。
 *
 * ## 目录策略
 *
 * Notion 导出解压后的结构：`Export-xxxx.../顶层页面 uuid/...`。
 * 外层的 `Export-xxxx` 目录剥掉（那是导出操作生成的包装），
 * 里面的内容按原层级搬进来，只去 UUID。
 *
 * ## CSV 的处理（手册 06）
 *
 * - CSV 转 Markdown 表格，作为**一篇笔记**（表头 + 表格）；
 * - 原 CSV 文件同时作为**附件**保留（用户可能要再处理）。
 */

import { executeImport } from './engine';
import { buildPlan } from './markdown-importer';
import { LIMITS, checkBatchLimits, splitPath } from './safety';
import { walkSource } from './directory-source';
import { csvToTable, rewriteNotionLinks, stripUuid, stripUuidPath } from './notion-format';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';

/** 附件扩展名（与 markdown 导入器一致）。 */
const KNOWN_ATTACHMENTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'pdf',
  'mp3',
  'wav',
  'mp4',
  'mov',
  'zip',
  'csv',
]);

/** Notion 导入器。 */
export const notionImporter: Importer = {
  id: 'notion',
  label: 'Notion 导出',
  description: 'Markdown & CSV 导出（zip 解压后的目录）。去掉 UUID 后缀，CSV 转表格。',
  accepts: { dirs: true, extensions: ['md', 'csv'] },
  pro: true, // 手册 06：★ Pro

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    const { files, warnings } = await walkSource(ctx.source);
    const batch = checkBatchLimits(files.map((file) => ({ path: file.path, size: file.size })));
    if (!batch.ok) throw new Error(`导入被拒绝：${batch.reason}`);

    const localWarnings = [...warnings];
    const items: PlanItem[] = [];

    // 重命名表：清理前路径 → 清理后路径。run 时用它改写链接。
    // scan 阶段先建（run 无法再访问 scan 的局部状态）。
    const renames = buildRenames(files.map((file) => file.path));
    ctx.renames = renames;

    for (const file of files) {
      if (file.size > LIMITS.maxFileBytes) {
        localWarnings.push(`${file.path}：超过 200MB，已跳过`);
        continue;
      }
      const { ext } = splitPath(file.path);
      const extension = ext.replace(/^\./, '').toLowerCase();
      const cleanPath = stripUuidPath(file.path);
      const targetPath = joinTarget(ctx.targetDir, cleanPath);
      const exists = await ctx.target.exists(targetPath);

      if (extension === 'md' || extension === 'markdown') {
        items.push({
          source: file.path,
          targetPath,
          kind: 'note',
          size: file.size,
          ...(exists ? { conflict: 'exists' as const } : {}),
        });
      } else if (extension === 'csv') {
        // CSV：转成一篇笔记（同名 .md）+ 原文件作为附件。
        const noteTarget = targetPath.replace(/\.csv$/i, '.md');
        const noteExists = await ctx.target.exists(noteTarget);
        items.push({
          source: file.path,
          targetPath: noteTarget,
          kind: 'note',
          size: file.size,
          ...(noteExists ? { conflict: 'exists' as const } : {}),
        });
        items.push({
          source: file.path,
          targetPath,
          kind: 'attachment',
          size: file.size,
          ...(exists ? { conflict: 'exists' as const } : {}),
        });
      } else if (KNOWN_ATTACHMENTS.has(extension)) {
        items.push({
          source: file.path,
          targetPath,
          kind: 'attachment',
          size: file.size,
          ...(exists ? { conflict: 'exists' as const } : {}),
        });
      }
      // 其它扩展名：静默跳过（导出里偶尔有 .json 配置，不值得警告）。
    }

    if (items.length === 0) localWarnings.push('没有找到可导入的 .md 或 .csv 文件');
    return buildPlan('notion', ctx.targetDir, items, localWarnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    const renames = ctx.renames ?? new Map<string, string>();
    const csvSources = new Set(
      plan.items
        .filter(
          (item) =>
            item.kind === 'note' && item.targetPath.endsWith('.md') && /\.csv$/i.test(item.source),
        )
        .map((item) => item.source),
    );

    yield* executeImport(notionImporter, plan, ctx, {
      transformNote: (raw, item) => {
        if (csvSources.has(item.source)) {
          // CSV → Markdown 表格。
          const table = csvToTable(raw);
          const name = stripUuid(item.targetPath.split('/').pop() ?? '').replace(/\.md$/i, '');
          return table === '' ? null : `# ${name}\n\n${table}\n`;
        }
        // Markdown：重写链接 + 顶部加来源说明。
        return rewriteNotionLinks(raw, renames);
      },
    });
  },
};

/** 拼目标路径。 */
function joinTarget(targetDir: string, relPath: string): string {
  return targetDir === '' ? relPath : `${targetDir}/${relPath}`;
}

/**
 * 构建重命名表（清理前 → 清理后）。
 *
 * key 是**源相对路径**（链接目标写的是源里的路径），value 是清理后的目标路径。
 */
function buildRenames(paths: string[]): Map<string, string> {
  const renames = new Map<string, string>();
  for (const path of paths) {
    renames.set(path, stripUuidPath(path));
  }
  return renames;
}
