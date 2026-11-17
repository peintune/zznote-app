/**
 * 语雀 `.lakebook` 导入器（IMP-06）。
 *
 * 格式解析在 `lakebook.ts`（纯函数）；本文件接进 IMP-01 框架：
 * - `scan`：解 tar → 组装 Lakebook → 按 toc 目录树产出计划；
 * - `run`：body_html 走现有 HTML 管线转 Markdown。
 *
 * ## 目录树
 *
 * toc 是扁平列表，用 `parent_uuid` 构造层级。`type: TITLE` 是分组标题
 * （没有文档），转成目录；`type: DOC` 转成笔记。
 *
 * ## 图片
 *
 * `body_html` 里的图片是语雀 CDN 链接（`https://cdn.nlark.com/...`）。
 * 导入时**保留原链接**（纯逻辑层不下载——下载属主进程注入，与 IMP-05
 * 的 `fetchImage` 同一模式，等真实样本验证后接）。
 */

import { executeImport } from './engine';
import { buildPlan } from './markdown-importer';
import { checkBatchLimits, splitPath } from './safety';
import { walkSource } from './directory-source';
import { assembleLakebook, readLakebookArchive, type TocEntry } from './lakebook';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';
import { htmlToMarkdown } from './html-markdown';

/** 语雀导入器。 */
export const yuqueImporter: Importer = {
  id: 'yuque',
  label: '语雀知识库',
  description: '语雀导出的 .lakebook 文件。目录树还原成层级，正文转 Markdown。',
  accepts: { extensions: ['lakebook'] },
  pro: true, // 手册 06：二级 Pro

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    const rootName = ctx.source.root.split('/').pop() ?? '';
    const fileName = await locateLakebook(ctx, rootName);
    const raw = await ctx.source.readBinary(fileName);

    const entries = readLakebookArchive(new Uint8Array(raw));
    const book = assembleLakebook(entries);

    // 防炸弹：文档数与总字节数再过一遍框架限额。
    const sizes = [...book.docs.values()].map((doc) => doc.bodyHtml.length);
    const batch = checkBatchLimits(
      [...book.docs.keys()].map((slug, index) => ({ path: `${slug}.md`, size: sizes[index] ?? 0 })),
    );
    if (!batch.ok) throw new Error(`导入被拒绝：${batch.reason}`);

    const warnings = [...book.warnings];
    const items: PlanItem[] = [];

    // 按 toc 顺序构建目录树路径。toc 之外的文档（已删除但仍在导出里）附在最后。
    const paths = buildTocPaths(book.toc);
    const seen = new Set<string>();

    for (const [slug, path] of paths) {
      const doc = book.docs.get(slug);
      if (!doc) continue; // 缺失的已在 warnings 里。
      seen.add(slug);
      const targetPath = joinTarget(ctx.targetDir, path);
      const exists = await ctx.target.exists(targetPath);
      items.push({
        source: `${slug}.json`,
        targetPath,
        kind: 'note',
        size: doc.bodyHtml.length,
        ...(exists ? { conflict: 'exists' as const } : {}),
      });
    }

    // toc 外的文档（孤儿）：平铺在根下。
    for (const [slug, doc] of book.docs) {
      if (seen.has(slug)) continue;
      warnings.push(`「${doc.title}」不在目录树里，放在顶层`);
      const targetPath = joinTarget(ctx.targetDir, `${safeName(doc.title)}.md`);
      const exists = await ctx.target.exists(targetPath);
      items.push({
        source: `${slug}.json`,
        targetPath,
        kind: 'note',
        size: doc.bodyHtml.length,
        ...(exists ? { conflict: 'exists' as const } : {}),
      });
    }

    if (items.length === 0) warnings.push('没有找到任何文档');
    return buildPlan('yuque', ctx.targetDir, items, warnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    const rootName = ctx.source.root.split('/').pop() ?? '';
    const fileName = await locateLakebook(ctx, rootName);
    const raw = await ctx.source.readBinary(fileName);
    const book = assembleLakebook(readLakebookArchive(new Uint8Array(raw)));
    // 文档在 tar 内部，读取必须从内存里的 Lakebook 来（见 engine 的 readNote 注入说明）。
    yield* executeImport(yuqueImporter, plan, ctx, {
      readNote: (item) => {
        const slug = splitPath(item.source).base.replace(/\.json$/i, '');
        // 「文档存在」而不是「body 非空」：表格文档的 body_html 就是空的，
        // 但它仍要产出提示文案（第一版把空 body 当跳过，表格文档变成 skipped）。
        return Promise.resolve(book.docs.has(slug) ? ' ' : null);
      },
      transformNote: (_raw, item) => {
        const slug = splitPath(item.source).base.replace(/\.json$/i, '');
        const doc = book.docs.get(slug);
        if (!doc) return null;
        if (doc.isTable) {
          const title = doc.title !== '' ? doc.title : slug;
          return `# ${title}\n\n> 这篇是语雀的表格/数据表文档，Markdown 无法还原，请回到语雀查看或导出 Excel。\n`;
        }
        const markdown = htmlToMarkdown(doc.bodyHtml).trim();
        const title = doc.title !== '' ? `# ${doc.title}\n\n` : '';
        return `${title}${markdown}\n`;
      },
    });
  },
};

/** 定位 .lakebook 文件（与 ENEX 的 locateEnex 同一策略，但支持子目录）。 */
async function locateLakebook(ctx: ImportContext, rootName: string): Promise<string> {
  if (/\.lakebook$/i.test(rootName)) return '';
  // 递归找：用户可能选的是「下载文件夹」而不是文件本身。
  const { files } = await walkSource(ctx.source);
  const found = files.filter((file) => /\.lakebook$/i.test(file.path.split('/').pop() ?? ''));
  if (found.length === 0) throw new Error(`没有找到 .lakebook 文件：${rootName}`);
  if (found.length > 1) throw new Error(`目录里有 ${found.length} 个 .lakebook，请逐个选择导入`);
  return found[0]!.path;
}

/** join 目标路径。 */
function joinTarget(targetDir: string, relPath: string): string {
  return targetDir === '' ? relPath : `${targetDir}/${relPath}`;
}

/** 文件名安全化。 */
function safeName(name: string): string {
  return (
    name
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || '未命名'
  );
}

/**
 * toc 扁平列表 → 每篇 DOC 的目标路径。
 *
 * TITLE 条目是分组（目录），DOC 是笔记。层级用 toc 里的 `parent_uuid`
 * 链构建；没有 uuid 的老导出退回 `level` 字段（按缩进层级维护目录栈）。
 */
export function buildTocPaths(toc: TocEntry[]): Map<string, string> {
  const paths = new Map<string, string>();
  // uuid → 目录路径（TITLE 与 DOC 都可能成为父节点；DOC 有子文档时也当目录用）。
  const dirByUuid = new Map<string, string>();
  const rootNameByUuid = new Map<string, string>();
  // level 兜底：按层级维护栈。
  const stack: string[] = [];
  let lastLevel = -1;

  for (const item of toc) {
    const title = safeName(item.title);
    // 换层时收缩栈。
    if (item.level > lastLevel + 1) {
      // 深跳：栈加深（后面处理）。
    } else if (item.level <= lastLevel) {
      stack.length = Math.max(item.level, 0);
    }
    lastLevel = item.level;

    // parent_uuid 优先（新版导出）。DOC 父节点存的路径带 .md，去掉。
    let dir = '';
    if (item.parentUuid && dirByUuid.has(item.parentUuid)) {
      dir = dirByUuid.get(item.parentUuid)!.replace(/\.md$/, '');
    } else if (stack.length > 0) {
      dir = stack.join('/');
    }

    const fullPath = dir === '' ? title : `${dir}/${title}`;
    if (item.uuid) {
      dirByUuid.set(item.uuid, fullPath);
      rootNameByUuid.set(item.uuid, title);
    }

    if (item.type === 'DOC' && item.url !== '') {
      paths.set(item.url, `${fullPath}.md`);
      // DOC 有子文档时它既是笔记也是目录：子文档的路径前缀是
      // 「它的目录」，等于父路径去掉 .md。**不覆盖** dirByUuid 里
      // 它自己的完整路径（子文档用父路径去掉扩展名拼自己的）。
      if (item.uuid) dirByUuid.set(item.uuid, fullPath);
    } else if (item.type === 'TITLE' && item.uuid) {
      // TITLE 的子文档以它为目录。
      stack.push(title);
    }
  }
  return paths;
}
