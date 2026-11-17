/**
 * PDF 导入器（IMP-02）。
 *
 * 手册 06 给了两种方式：① 作为附件放进笔记库（可检索）② 抽取文字生成 Markdown。
 *
 * 本卡交付**方式①**，并给出方式②的明确边界：
 * PDF 的文字抽取需要解析内容流（字体编码、ToUnicode CMap、坐标重排），
 * 这是 `pdf.js` 级别的工作量（37MB）。而笔记场景里 PDF 更多是「原件留档」，
 * 不是「要编辑的正文」——放进库里能被文件名与后续的 OCR/索引覆盖就够了。
 *
 * 所以本导入器就是「把 PDF 连同一份索引说明一起复制进库」：
 * 复制 PDF + 生成同名的 `.md` 占位笔记（记录来源），这样它在文件树与搜索里都有存在感。
 */

import { executeImport } from './engine';
import { buildPlan } from './markdown-importer';
import { checkBatchLimits, sanitizeFileName, splitPath } from './safety';
import { walkSource } from './directory-source';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';

const PDF_LIMIT = 200 * 1024 * 1024;

export const pdfImporter: Importer = {
  id: 'pdf',
  label: 'PDF 文档',
  description: '一个或多个 .pdf。原样放进笔记库（不改内容），并生成一条同名笔记便于查找。',
  accepts: { dirs: true, extensions: ['pdf'] },
  pro: false,

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    const { files, warnings } = await walkSource(ctx.source);
    const pdfFiles = files.filter((file) => /\.pdf$/i.test(file.path));

    if (pdfFiles.length === 0) {
      throw new Error('这个目录里没有 .pdf 文件');
    }

    const batch = checkBatchLimits(pdfFiles.map((file) => ({ path: file.path, size: file.size })));
    if (!batch.ok) throw new Error(`导入被拒绝：${batch.reason}`);

    const localWarnings = [...warnings];
    const items: PlanItem[] = [];

    for (const file of pdfFiles) {
      if (file.size > PDF_LIMIT) {
        localWarnings.push(`${file.path}：超过 200MB，已跳过`);
        continue;
      }

      const { base } = splitPath(file.path);
      const name = sanitizeFileName(base);

      // ① PDF 原件作为附件。
      const pdfTarget = `${ctx.targetDir === '' ? '' : `${ctx.targetDir}/`}${name}.pdf`;
      items.push({
        source: file.path,
        targetPath: pdfTarget,
        kind: 'attachment',
        size: file.size,
        ...((await ctx.target.exists(pdfTarget)) ? { conflict: 'exists' as const } : {}),
      });

      // ② 同名占位笔记：说明这是 PDF，避免它在搜索里「不存在」。
      const noteTarget = `${ctx.targetDir === '' ? '' : `${ctx.targetDir}/`}${name}.md`;
      items.push({
        source: file.path,
        targetPath: noteTarget,
        kind: 'note',
        // 占位笔记很小，不占源文件大小（否则统计会翻倍）。
        size: 0,
        ...((await ctx.target.exists(noteTarget)) ? { conflict: 'exists' as const } : {}),
      });
    }

    return buildPlan('pdf', ctx.targetDir, items, localWarnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    // 引擎默认「读文本 → 转换 → 写」；PDF 是二进制，走不通。
    // 这里用 `transformNote` 直接生成占位笔记的内容——引擎仍负责冲突、进度、报告，
    // 只是内容不来自 `readText`。这是本卡对框架的唯一一处「特殊用法」。
    const sizes = new Map(plan.items.map((item) => [item.source, item.size]));

    yield* executeImport(pdfImporter, plan, ctx, {
      transformNote: (_raw, item) => {
        const name = item.source.split('/').pop() ?? item.source;
        return pdfPlaceholder(name, sizes.get(item.source) ?? 0);
      },
    });
  },
};

/**
 * PDF 占位笔记的内容。
 *
 * 这段文字是导出给用户的可见说明，所以用自然语言而不是技术描述：
 * 用户点开这条笔记应该知道「原件在哪、为什么没有正文」。
 */
export function pdfPlaceholder(sourceName: string, size: number): string {
  const sizeText = formatBytes(size);
  return [
    `# ${stripExtension(sourceName)}`,
    '',
    `> 这是从 PDF 导入的占位笔记。原件 \`${sourceName}\`（${sizeText}）已复制到同一目录。`,
    '',
    'PDF 的文字抽取需要完整的字体编码与版面分析，当前版本没有实现。',
    '如果你需要可编辑的正文，可以先用系统的「预览」或任意 PDF 工具导出为文本，再导入。',
    '',
  ].join('\n');
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
