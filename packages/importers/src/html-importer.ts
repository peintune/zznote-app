/**
 * HTML 导入器（IMP-02）。
 *
 * 手册 06 的 `html` 来源：单个 HTML，或网页另存为得到的「HTML + _files 目录」。
 *
 * 流程：读 HTML（检测编码）→ 剥掉 `<script>/<style>` → 转 Markdown →
 * 把 `_files` 目录里的图片一并作为附件复制 → 写笔记。
 *
 * 不做 Readability 正文提取：那需要判断「哪块是正文」，误判时用户会丢内容。
 * 本卡保留整页正文（导航、页脚也在），由用户导入后自己删——**宁可多给不可少给**。
 */

import { LIMITS, checkBatchLimits, sanitizeFileName, splitPath } from './safety';
import { executeImport } from './engine';
import { htmlTitle, htmlToMarkdown, rewriteLocalImages } from './html-markdown';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';
import { buildPlan } from './markdown-importer';
import { walkSource } from './directory-source';

/** 视为「网页另存为」的资源目录后缀。 */
const RESOURCE_DIR = /_files$/i;

/** 附件扩展名（`_files` 目录里的东西）。 */
const ASSET_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'ico',
  'css',
  'js',
  'woff',
  'woff2',
  'ttf',
  'eot',
]);

export const htmlImporter: Importer = {
  id: 'html',
  label: 'HTML 网页',
  description:
    '单个 HTML 文件，或浏览器「另存为」得到的「网页 + _files 目录」。转成 Markdown 笔记。',
  accepts: { dirs: true, extensions: ['html', 'htm'] },
  pro: false,

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    // 需要目录条目：要判断 `xxx_files/` 是否存在（空目录不含文件）。
    const { files, warnings } = await walkSource(ctx.source, '', 0, { includeDirs: true });

    const batch = checkBatchLimits(files.map((file) => ({ path: file.path, size: file.size })));
    if (!batch.ok) throw new Error(`导入被拒绝：${batch.reason}`);

    const localWarnings = [...warnings];
    const items: PlanItem[] = [];

    // 主文档：优先根目录的 .html；没有就用第一个找到的。
    const htmlFiles = files
      .filter((file) => /\.html?$/i.test(file.path))
      .sort((a, b) => (a.path.includes('/') ? 1 : 0) - (b.path.includes('/') ? 1 : 0));

    if (htmlFiles.length === 0) {
      throw new Error('这个目录里没有 HTML 文件');
    }
    if (htmlFiles.length > 1) {
      localWarnings.push(`找到 ${htmlFiles.length} 个 HTML，只导入第一个：${htmlFiles[0]!.path}`);
    }

    const main = htmlFiles[0]!;
    const { base } = splitPath(main.path);
    // 同目录下的 `_files` 资源目录。
    const resourceDir = files.find(
      (file) => file.kind === 'directory' && RESOURCE_DIR.test(file.path),
    )?.path;

    // 笔记名：优先文件名的可读化，`:...:` 这类非法字符会被净化。
    const noteName = sanitizeFileName(base);
    const targetPath = joinTarget(ctx.targetDir, `${noteName}.md`);
    const exists = await ctx.target.exists(targetPath);

    items.push({
      source: main.path,
      targetPath,
      kind: 'note',
      size: main.size,
      ...(exists ? { conflict: 'exists' as const } : {}),
    });

    // 资源：只收 `_files` 目录里的（网页另存为的约定）。
    // 其它目录里的文件不收——可能是用户混在同一个文件夹里的无关文件。
    if (resourceDir) {
      const assets = files.filter(
        (file) =>
          file.kind === 'file' &&
          file.path.startsWith(`${resourceDir}/`) &&
          ASSET_EXT.has(splitPath(file.path).ext.replace(/^\./, '').toLowerCase()),
      );

      for (const asset of assets) {
        if (asset.size > LIMITS.maxFileBytes) {
          localWarnings.push(`${asset.path}：超过 200MB，已跳过`);
          continue;
        }
        // 附件统一放在笔记同级的 `附件/` 下，文件名保持不变（HTML 里的引用按文件名匹配）。
        const assetName = asset.path.split('/').pop() ?? asset.path;
        const assetTarget = joinTarget(ctx.targetDir, `附件/${assetName}`);
        const assetExists = await ctx.target.exists(assetTarget);
        items.push({
          source: asset.path,
          targetPath: assetTarget,
          kind: 'attachment',
          size: asset.size,
          ...(assetExists ? { conflict: 'exists' as const } : {}),
        });
      }

      if (assets.length === 0) {
        localWarnings.push(`${resourceDir} 里没有可识别的图片或样式资源`);
      }
    } else {
      localWarnings.push('没有找到 _files 资源目录，图片会保留原始链接（可能失效）');
    }

    // 记住主文档与资源目录，`run` 要用。
    return buildPlan('html', ctx.targetDir, items, localWarnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    // 资源文件名：`run` 里要用来改写图片引用。
    const assets = new Set(
      plan.items
        .filter((item) => item.kind === 'attachment')
        .map((item) => item.targetPath.split('/').pop() ?? ''),
    );

    yield* executeImport(htmlImporter, plan, ctx, {
      transformNote: (raw) => convertHtml(raw, assets).markdown,
    });
  },
};

/** 拼目标路径。 */
function joinTarget(targetDir: string, relPath: string): string {
  return targetDir === '' ? relPath : `${targetDir}/${relPath}`;
}

/**
 * HTML 内容转 Markdown 并改写本地图片引用。
 *
 * 独立导出以便单测：转换本身的正确性（标题、列表、表格、代码块）
 * 比「导入流程」更值得逐条断言。
 */
export function convertHtml(
  html: string,
  availableAssets: ReadonlySet<string>,
): { markdown: string; title: string; rewrittenImages: number } {
  const title = htmlTitle(html);
  const raw = htmlToMarkdown(html);
  const { content, rewritten } = rewriteLocalImages(raw, new Set(availableAssets));

  return { markdown: content, title, rewrittenImages: rewritten };
}
