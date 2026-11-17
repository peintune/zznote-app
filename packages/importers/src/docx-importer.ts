/**
 * Word（docx）导入器（IMP-02）。
 *
 * 流程：读 docx 字节 → `@zznote/core` 的 `extractDocx` 拿段落 → 序列化成 Markdown。
 *
 * 为什么序列化而不是「mammoth 转 HTML 再转 Markdown」（手册建议的路线）：
 * 那条路是 docx → HTML → Markdown，两次有损转换，而且 mammoth 在 `importers` 的
 * 依赖白名单外。直接从段落生成 Markdown 只需处理「标题 / 段落 / 列表」三件事，
 * 中间不产生任何可丢失的结构。
 *
 * 代价：**样式（加粗、颜色、表格边框）不保留**。这与 PV-03 的查看器取舍一致——
 * 导入的目标是「内容进得来、搜得到、改得动」，不是「还原版式」。
 */

import { extractDocx, type DocxParagraph } from '@zznote/core';

import { executeImport } from './engine';
import { buildPlan } from './markdown-importer';
import { LIMITS, checkBatchLimits, sanitizeFileName, splitPath } from './safety';
import { walkSource } from './directory-source';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';

/** 源里读二进制：docx 不是文本，`SourceFs.readText` 会把它当 UTF-8 读坏。 */
type BinarySource = ImportContext['source'] & { readBinary(relPath: string): Promise<Uint8Array> };

export const docxImporter: Importer = {
  id: 'docx',
  label: 'Word 文档',
  description: '一个或多个 .docx。转成 Markdown 笔记，保留标题层级、段落、列表。',
  accepts: { dirs: true, extensions: ['docx'] },
  pro: false,

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    const { files, warnings } = await walkSource(ctx.source);
    const docxFiles = files.filter((file) => /\.docx$/i.test(file.path));

    if (docxFiles.length === 0) {
      throw new Error('这个目录里没有 .docx 文件');
    }

    const batch = checkBatchLimits(docxFiles.map((file) => ({ path: file.path, size: file.size })));
    if (!batch.ok) throw new Error(`导入被拒绝：${batch.reason}`);

    const localWarnings = [...warnings];
    const items: PlanItem[] = [];

    for (const file of docxFiles) {
      if (file.size > LIMITS.maxFileBytes) {
        localWarnings.push(`${file.path}：超过 200MB，已跳过`);
        continue;
      }

      const { base } = splitPath(file.path);
      const targetPath = joinTarget(ctx.targetDir, `${sanitizeFileName(base)}.md`);
      const exists = await ctx.target.exists(targetPath);

      items.push({
        source: file.path,
        targetPath,
        kind: 'note',
        size: file.size,
        ...(exists ? { conflict: 'exists' as const } : {}),
      });
    }

    return buildPlan('docx', ctx.targetDir, items, localWarnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    // 引擎的 `transformNote` 只给文本；docx 要字节，所以这里自己预转换：
    // 先把每个源文件的 Markdown 算好，再让引擎按文本处理。
    // 好处是失败的转换能在 `item` 事件里报告，而不是整个导入崩掉。
    const source = ctx.source as BinarySource;
    const converted = new Map<string, string>();
    const failures = new Map<string, string>();

    for (const item of plan.items) {
      if (item.kind !== 'note') continue;
      try {
        const bytes = await source.readBinary(item.source);
        converted.set(item.source, docxToMarkdown(bytes));
      } catch (caught) {
        failures.set(item.source, caught instanceof Error ? caught.message : String(caught));
      }
    }

    yield* executeImport(docxImporter, plan, ctx, {
      transformNote: (raw, item) => {
        const failure = failures.get(item.source);
        if (failure) throw new Error(failure);
        // 这里不读 `raw`（它是被读坏的二进制），用预转换结果。
        void raw;
        return converted.get(item.source) ?? null;
      },
    });
  },
};

/** 拼目标路径。 */
function joinTarget(targetDir: string, relPath: string): string {
  return targetDir === '' ? relPath : `${targetDir}/${relPath}`;
}

/**
 * docx 字节 → Markdown。
 *
 * 标题映射：`heading: 1` → `#`，`0` → 普通段落。
 * 列表项统一用 `-`（不还原有序列表的编号：docx 的编号定义在 `numbering.xml` 里，
 * 解析它要为「续号、多级」写不少代码，而 `-` 在阅读时不损失信息）。
 */
export function docxToMarkdown(bytes: Uint8Array): string {
  const { document, warnings } = extractDocx(bytes);

  if (document.paragraphs.length === 0) {
    throw new Error(warnings[0] ?? 'docx 里没有可读的段落');
  }

  const lines: string[] = [];

  for (const paragraph of document.paragraphs) {
    lines.push(...paragraphToLines(paragraph));
  }

  return `${lines.join('\n').trim()}\n`;
}

/** 单个段落的 Markdown 行。 */
export function paragraphToLines(paragraph: DocxParagraph): string[] {
  const text = paragraph.text.trim();
  if (text === '') return [];

  if (paragraph.list) {
    return [`- ${text}`];
  }

  if (paragraph.heading > 0) {
    // 标题后空一行：Markdown 的标题与正文之间需要空行，否则渲染成同一段。
    return [`${'#'.repeat(paragraph.heading)} ${text}`, ''];
  }

  return [text, ''];
}
