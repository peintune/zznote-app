/**
 * 印象笔记 / Evernote `.enex` 导入器（IMP-04）。
 *
 * 格式解析在 `enex.ts`（纯函数，可单测）；本文件把它接进 IMP-01 框架：
 * - `scan`：流式解析全部 `<note>`，产出计划（笔记 + 附件）；
 * - `run`：逐条转换写盘。
 *
 * ## 与其它导入器的差异
 *
 * **源是单文件而不是目录**。`SourceFs` 按目录设计，这里在 `scan` 时把
 * 整个 `.enex` 读进内存**一次**（`LIMITS.maxFileBytes` 限制 200MB），
 * 之后全部在内存里切片——ENEX 无法随机访问，流式库（sax）能省内存
 * 但复杂度不值当（单文件 200MB 上限已把最坏情况框住）。
 *
 * ## 笔记本 → 目录
 *
 * ENEX **不包含**笔记本信息（Evernote 的导出按笔记本分文件，一个
 * `.enex` 一个笔记本）。所以目录结构 = `targetDir/文件名/`，即整个
 * `.enex` 的内容进一个以文件名命名的子目录，与 Notion 导入器的
 * 「顶层目录以导出文件名命名」保持一致。
 */

import { enexToPlanItems } from './enex-scan';
import { LIMITS } from './safety';
import { buildPlan } from './markdown-importer';
import type { ImportContext, ImportEvent, ImportPlan, Importer } from './types';
import { EnexError, isEnexFile, parseEnex, renderEnexNote } from './enex';

/** 附件统一放笔记同级的 `附件/` 目录（与 html 导入器一致）。 */
const ATTACHMENTS_DIR = '附件';

/** 印象笔记导入器。 */
export const enexImporter: Importer = {
  id: 'enex',
  label: '印象笔记 / Evernote',
  description: '.enex 导出文件。ENML 转 Markdown，图片与附件导出，标签写进 frontmatter。',
  accepts: { extensions: ['enex'] },
  pro: true, // 手册 06：★ Pro

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    // 源可能是「.enex 文件本身」也可能是「只含一个 .enex 的目录」
    // （界面选择器两种都允许）。统一归一到文件相对路径。
    const fileName = await locateEnex(ctx);

    // 整读一次（200MB 上限挡住最坏情况；见文件头注释）。
    const raw = await ctx.source.readText(fileName);
    if (raw.length > LIMITS.maxFileBytes) {
      throw new EnexError('文件超过 200MB 上限');
    }

    const scan = await enexToPlanItems(raw, ctx, targetBase(ctx, fileName));
    return buildPlan('enex', ctx.targetDir, scan.items, scan.warnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    // ENEX 的写入语义（按 note 聚合多个附件、frontmatter 组装）
    // 超出了引擎 `transformNote` 的能力，走专用执行路径。
    yield* enexRun(plan, ctx);
  },
};

/** 定位 .enex 文件：root 本身是文件，或目录里唯一的 .enex。 */
async function locateEnex(ctx: ImportContext): Promise<string> {
  const rootName = ctx.source.root.split('/').pop() ?? '';
  if (isEnexFile(rootName)) return '';
  const entries = await ctx.source.list();
  const found = entries.filter(
    (entry) => entry.kind === 'file' && isEnexFile(entry.path.split('/').pop() ?? ''),
  );
  if (found.length === 0) throw new EnexError(`没有找到 .enex 文件：${rootName}`);
  if (found.length > 1) {
    throw new EnexError(`目录里有 ${found.length} 个 .enex 文件，请逐个选择导入`);
  }
  return found[0]!.path;
}

/** 拼目标路径。 */
function targetBase(ctx: ImportContext, fileName: string): string {
  const stem =
    fileName
      .split('/')
      .pop()
      ?.replace(/\.enex$/i, '') ?? '印象笔记';
  const dir = stem !== '' ? stem : '印象笔记';
  return ctx.targetDir === '' ? dir : `${ctx.targetDir}/${dir}`;
}

/** run 的专用执行：笔记内容要按「标题 + 附件 hash」组装，transformNote 不够用。 */
async function* enexRun(
  plan: ImportPlan,
  ctx: ImportContext,
): AsyncGenerator<ImportEvent, void, void> {
  const fileName = await locateEnex(ctx);
  const raw = await ctx.source.readText(fileName);
  const base = targetBase(ctx, fileName);

  // 先把计划里的目标路径按 source 索引好。
  const targets = new Map(plan.items.map((item) => [item.source, item.targetPath] as const));

  // 逐条解析并写盘。事件结构与 executeImport 对齐（start/item/done），
  // 但内容转换是 ENEX 特有的（frontmatter + 附件改写），不能走 transformNote
  // ——那只会拿到单条目文本，而这里要按 note 聚合多条资源。
  const startedAt = Date.now();
  const results: { source: string; targetPath: string; status: 'ok' | 'failed'; error?: string }[] =
    [];
  let index = 0;
  let cancelled = false;
  let bytes = 0;
  const warnings = [...plan.warnings];

  const notes: {
    source: string;
    markdown: string;
    attachments: { hash: string; base64: string; target: string }[];
  }[] = [];
  for await (const note of parseEnex(raw, ctx.signal)) {
    if (ctx.signal?.aborted) {
      cancelled = true;
      break;
    }
    const source = `note:${index}`;
    const markdown = renderEnexNote(note, ATTACHMENTS_DIR);
    const attachments = note.resources.map((resource) => ({
      hash: resource.hash,
      base64: resource.base64,
      target:
        targets.get(`resource:${index}:${resource.hash}`) ??
        `${base}/${ATTACHMENTS_DIR}/${resource.fileName}`,
    }));
    notes.push({ source, markdown, attachments });
    index += 1;
  }

  yield { type: 'start', total: notes.length };

  index = 0;
  for (const note of notes) {
    if (ctx.signal?.aborted) {
      cancelled = true;
      break;
    }
    try {
      const target = targets.get(note.source) ?? note.source;
      await ctx.target.writeText(target, note.markdown);
      for (const attachment of note.attachments) {
        if (attachment.base64 === '') continue;
        const data = Buffer.from(attachment.base64, 'base64');
        await ctx.target.writeBinary(attachment.target, new Uint8Array(data));
        bytes += data.byteLength;
      }
      bytes += note.markdown.length;
      results.push({ source: note.source, targetPath: target, status: 'ok' });
      yield { type: 'item', index, source: note.source, targetPath: target, status: 'ok' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        source: note.source,
        targetPath: targets.get(note.source) ?? note.source,
        status: 'failed',
        error: message,
      });
      warnings.push(`第 ${index + 1} 条笔记写入失败：${message}`);
      yield {
        type: 'item',
        index,
        source: note.source,
        targetPath: targets.get(note.source) ?? note.source,
        status: 'failed',
      };
    }
    index += 1;
  }

  yield {
    type: 'done',
    report: {
      importerId: 'enex',
      targetDir: ctx.targetDir,
      startedAt,
      finishedAt: Date.now(),
      cancelled,
      results,
      warnings,
      stats: {
        ok: results.filter((item) => item.status === 'ok').length,
        skipped: 0,
        failed: results.filter((item) => item.status === 'failed').length,
        bytes,
      },
    },
  };
}
