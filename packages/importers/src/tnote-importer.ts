/**
 * 旧版 `.tnote` 导入器（IMP-03）。
 *
 * 手册 03「旧版 `.tnote` 迁移」：`.tnote` 是旧版 `editor.getJSON()` 的直接落盘结果，
 * 所以迁移本质是「Tiptap JSON → Markdown」。手册建议用新编辑器的 schema 生成
 * headless ProseMirror 文档再序列化，但这条路在新仓库里走不通：
 *
 * 1. `@zznote/editor` 的扩展清单是**新**编辑器的（Tiptap 3 + 不同扩展集）；
 *    旧文档里的 `applicationFileComponent`、`draggableItem`、Pro 的 `details`
 *    在新 schema 里根本不存在，ProseMirror 会直接丢节点（静默丢内容）。
 * 2. `importers` 不能依赖 `editor`（依赖方向：importers → core/share），
 *    而让编辑器核心依赖 Tiptap 运行时又会把 Node 侧 import 变重。
 *
 * 所以这里写一个**保守的单向渲染器**（`tnote/` 目录）：认得的节点按语义转成
 * Markdown，不认得的节点递归摊平内容、记一条警告，**绝不静默丢弃**。
 * 详见 ADR 0028。
 *
 * 与手册的一处刻意偏离：手册写「原文件移到 `.zznote/legacy-backup/`」，
 * 这里**不移动、不删除源文件**。源目录常常在笔记库之外（用户从旧电脑拷过来的文件夹），
 * 对别人的目录做移动属于破坏性操作，与硬性规则 9「只写用户明确操作的文件」冲突。
 * 迁移是只读的，旧文件留在原位，要不要清理由用户决定（STATUS 已记为遗留）。
 */

import { executeImport } from './engine';
import { buildPlan } from './markdown-importer';
import { LIMITS, checkBatchLimits, sanitizeFileName, splitPath, withImportMeta } from './safety';
import { walkSource } from './directory-source';
import type { ImportContext, ImportEvent, ImportPlan, Importer, PlanItem } from './types';

import {
  assetFileName,
  extOf,
  parseDataUrl,
  resolveAsset,
  type AssetFetcher,
} from './tnote/assets';
import { renderTnote } from './tnote/blocks';
import { parseTnote, TnoteParseError } from './tnote/parse';
import type { ResolvedAsset, TnoteAssetRef } from './tnote/types';

/** 已解析但还没落盘的附件；`null` 表示解析失败。 */
type AssetCache = Map<string, ResolvedAsset | null>;

/** 附件缓存键：源笔记路径 + 图片序号。 */
function cacheKey(notePath: string, index: number): string {
  return `${notePath}#${index}`;
}

/**
 * 远程图片的下载实现。
 *
 * 默认用全局 `fetch`（Node 22+ 自带）。测试与 E2E 通过 `setTnoteFetcher(null)`
 * 关掉网络——迁移的正确性不该依赖外部站点是否还活着。
 */
let fetcher: AssetFetcher | null = (url) => defaultFetch(url);

/** 仅供测试：替换或关闭远程下载。传 `null` 表示不下载。 */
export function setTnoteFetcher(next: AssetFetcher | null): void {
  fetcher = next;
}

/** 默认下载：15 秒超时，非 2xx 视为失败。 */
async function defaultFetch(url: string): Promise<Uint8Array | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 从源里读一个相对笔记所在目录的文件；读不到返回 `null`。 */
async function makeLocalReader(
  source: ImportContext['source'],
  noteDir: string,
): Promise<(relPath: string) => Promise<Uint8Array | null>> {
  return async (relPath) => {
    const joined = noteDir === '' ? relPath : `${noteDir}/${relPath}`;
    return source.readBinary(joined).catch(() => null);
  };
}

/** 解析一篇笔记里的全部图片，写入缓存。 */
async function resolveNoteAssets(
  raw: string,
  notePath: string,
  source: ImportContext['source'],
  cache: AssetCache,
): Promise<{ assets: TnoteAssetRef[] }> {
  const { doc } = parseTnote(raw);
  // 先渲染一次（不改写 src）拿到图片清单；`index` 就是后面改写用的键。
  const { assets } = renderTnote(doc);
  const { dir } = splitPath(notePath);
  const readLocal = await makeLocalReader(source, dir);

  for (const ref of assets) {
    const key = cacheKey(notePath, ref.index);
    if (cache.has(key)) continue;
    const resolved = await resolveAsset(ref, readLocal, fetcher);
    cache.set(key, resolved);
  }

  return { assets };
}

export const tnoteImporter: Importer = {
  id: 'tnote',
  label: '旧版知周笔记',
  description: '旧版 `.tnote` 文件（Tiptap JSON）。转成 Markdown，图片复制到附件目录。',
  accepts: { dirs: true, extensions: ['tnote'] },
  pro: false,

  async scan(ctx: ImportContext): Promise<ImportPlan> {
    const { files, warnings } = await walkSource(ctx.source);
    const notes = files.filter((file) => /\.tnote$/i.test(file.path));

    if (notes.length === 0) {
      throw new Error('这个目录里没有 .tnote 文件');
    }

    const batch = checkBatchLimits(notes.map((file) => ({ path: file.path, size: file.size })));
    if (!batch.ok) throw new Error(`导入被拒绝：${batch.reason}`);

    const localWarnings = [...warnings];
    const items: PlanItem[] = [];
    let remoteAssets = 0;

    for (const file of notes) {
      if (file.size > LIMITS.maxFileBytes) {
        localWarnings.push(`${file.path}：超过 200MB，已跳过`);
        continue;
      }

      const { dir, base } = splitPath(file.path);
      const noteName = sanitizeFileName(base);
      // 目标路径 = 目标目录 + 源里的子目录 + 笔记名。与其余导入器一致：
      // **保留源目录结构**，这样旧库里按文件夹分好的笔记迁移后还是同样的分组。
      const targetSubDir = joinPath(ctx.targetDir, dir);
      const noteTarget = joinPath(targetSubDir, `${noteName}.md`);
      const noteExists = await ctx.target.exists(noteTarget);

      items.push({
        source: file.path,
        targetPath: noteTarget,
        kind: 'note',
        size: file.size,
        ...(noteExists ? { conflict: 'exists' as const } : {}),
      });

      // 图片：解析失败（JSON 坏了）时只报一条警告，不再往下拆图片。
      //
      // 这里**只渲染、不解析字节**：`scan` 是「只分析」的语义（手册 06），
      // 而解析图片要读磁盘、甚至要下载远程图，那会让「预览一下」变成几秒钟的等待。
      let assets: TnoteAssetRef[];
      try {
        const raw = await ctx.source.readText(file.path);
        assets = renderTnote(parseTnote(raw).doc).assets;
      } catch (caught) {
        localWarnings.push(`${file.path}：${describe(caught)}`);
        continue;
      }

      for (const ref of assets) {
        if (/^https?:\/\//i.test(ref.src)) remoteAssets += 1;
        const ext = assetExt(ref);
        const assetTarget = joinPath(targetSubDir, `附件/${assetFileName(noteName, ref, ext)}`);
        const assetExists = await ctx.target.exists(assetTarget);
        items.push({
          source: file.path,
          assetIndex: ref.index,
          targetPath: assetTarget,
          kind: 'attachment',
          size: 0,
          ...(assetExists ? { conflict: 'exists' as const } : {}),
        });
      }

      if (assets.length === 0) {
        localWarnings.push(`${file.path}：没有图片`);
      }
    }

    if (remoteAssets > 0) {
      localWarnings.push(
        `有 ${remoteAssets} 张远程图片，导入时会尝试下载；下载失败的保留原链接（图片可能打不开）`,
      );
    }

    return buildPlan('tnote', ctx.targetDir, items, localWarnings);
  },

  async *run(plan: ImportPlan, ctx: ImportContext): AsyncIterable<ImportEvent> {
    const cache: AssetCache = new Map();

    yield* executeImport(tnoteImporter, plan, ctx, {
      async transformNote(raw, item) {
        let parsed;
        try {
          parsed = parseTnote(raw);
        } catch (caught) {
          // 带上 `cause`：迁移报告只展示 message，但调试时能看到原始异常。
          throw new Error(describe(caught), { cause: caught });
        }

        await resolveNoteAssets(raw, item.source, ctx.source, cache);

        // 只改写在计划里会落盘的图片；解析失败的保留原始 src。
        // 附件与笔记同目录（`scan` 里都用源文件所在的 `dir`），所以相对路径
        // 就是「目标路径去掉笔记目录前缀」。
        const noteDir = item.targetPath.includes('/')
          ? item.targetPath.slice(0, item.targetPath.lastIndexOf('/'))
          : '';
        const planned = new Map<number, string>();
        for (const plannedItem of plan.items) {
          if (plannedItem.kind !== 'attachment' || plannedItem.source !== item.source) continue;
          if (plannedItem.assetIndex === undefined) continue;
          planned.set(plannedItem.assetIndex, plannedItem.targetPath);
        }

        const { markdown } = renderTnote(parsed.doc, {
          imageSrc: (ref) => {
            const target = planned.get(ref.index);
            const resolved = cache.get(cacheKey(item.source, ref.index));
            if (!target || !resolved) return null;
            return relativeTo(noteDir, target);
          },
        });

        // `parsed.warnings` / 渲染警告都是「节点类型级」的提示，与具体内容无关，
        // 但仍不写进报告：一条笔记几十张图的警告会把报告刷成噪音。
        // 需要看诊断时用 `parseTnote` + `renderTnote` 单独跑。
        //
        // frontmatter 由这里补，而不是交给引擎：`shouldAddMeta('tnote')` 是 false，
        // 因为引擎会写 `imported: tnote@<日期>`，而迁移还额外需要旧路径（`source`）——
        // 两者一起写在这里，用户打开笔记就能看到「从哪个 .tnote 来的」。
        return withImportMeta(markdown, item.source, 'tnote');
      },

      async writeAttachment(item) {
        if (item.assetIndex === undefined) return false;
        const key = cacheKey(item.source, item.assetIndex);
        if (!cache.has(key)) {
          // 计划里有、缓存里没有：`scan` 与 `run` 之间源文件被改过。
          const raw = await ctx.source.readText(item.source);
          await resolveNoteAssets(raw, item.source, ctx.source, cache);
        }

        const resolved = cache.get(key) ?? null;
        if (!resolved) {
          // 抛错而不是静默跳过：报告里能看见「哪张图没搬过来」，
          // 而笔记正文仍保留原始链接，用户还有线索。
          throw new Error('图片未能读取或下载，正文保留原链接');
        }

        await ctx.target.writeBinary(item.targetPath, resolved.bytes);
        return true;
      },
    });
  },
};

/** 计划阶段算扩展名：`data:` 看 MIME，其余看路径后缀。 */
function assetExt(ref: TnoteAssetRef): string {
  const dataUrl = parseDataUrl(ref.src);
  if (dataUrl) return dataUrl.ext;
  return extOf(ref.src.split(/[?#]/)[0] ?? ref.src);
}

/** 拼目标相对路径；任一段为空就跳过，避免出现 `//` 或结尾 `/`。 */
function joinPath(left: string, right: string): string {
  if (left === '') return right;
  if (right === '') return left;
  return `${left}/${right}`;
}

/** 从 `from` 到 `to` 的相对路径（两者都是笔记库内相对路径）。 */
function relativeTo(fromDir: string, to: string): string {
  if (fromDir === '') return to;
  if (!to.startsWith(`${fromDir}/`)) return to;
  return to.slice(fromDir.length + 1);
}

/** 把异常转成一句人话（迁移报告要直接展示）。 */
function describe(caught: unknown): string {
  if (caught instanceof TnoteParseError) return caught.message;
  return caught instanceof Error ? caught.message : String(caught);
}
