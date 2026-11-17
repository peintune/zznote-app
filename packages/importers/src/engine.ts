/**
 * 导入器注册表与执行引擎（IMP-01）。
 *
 * 引擎负责「框架该做的事」，导入器只管「这个来源有什么特点」：
 * - 冲突解决（skip / rename / overwrite）
 * - 逐项进度上报
 * - 取消检查
 * - 报告汇总
 *
 * 这样 IMP-02 的 markdown/html/docx 三个导入器都不必各写一遍冲突与进度逻辑。
 */

import type {
  ConflictPolicy,
  ImportContext,
  ImportEvent,
  ImportPlan,
  ImportReport,
  ImportResultItem,
  Importer,
  PlanItem,
  TargetFs,
} from './types';
import { resolveConflict, withImportMeta } from './safety';

/** 注册表。用 Map 保序，界面按注册顺序展示。 */
const REGISTRY = new Map<string, Importer>();

/** 注册一个导入器。重复 id 会直接报错——静默覆盖会让「到底用了哪个」变玄学。 */
export function registerImporter(importer: Importer): void {
  if (REGISTRY.has(importer.id)) {
    throw new Error(`导入器 id 重复：${importer.id}`);
  }
  REGISTRY.set(importer.id, importer);
}

/** 取一个导入器。 */
export function getImporter(id: string): Importer | undefined {
  return REGISTRY.get(id);
}

/** 列出全部导入器（按注册顺序）。 */
export function listImporters(): Importer[] {
  return [...REGISTRY.values()];
}

/** 仅供测试：清空注册表。 */
export function resetRegistry(): void {
  REGISTRY.clear();
}

/**
 * 把计划里的 targetPath 修正为「实际会写的路径」。
 *
 * 冲突处理发生在 `scan` 之后、`run` 之前：计划的 targetPath 是「理想路径」，
 * 真正落盘时可能因为期间有新文件而需要改名。这里只处理**一次**重算，
 * 不做动态调整——用户在预览里看到的路径应该就是他最后拿到的路径。
 */
export function applyConflictPolicy(
  plan: ImportPlan,
  policy: ConflictPolicy,
  exists: (path: string) => boolean,
): ImportPlan {
  const items: PlanItem[] = [];
  const taken = new Set<string>();

  for (const item of plan.items) {
    // 同批次内的重名也要算冲突：两个源文件同名时不能都写同一个目标。
    const has = (path: string): boolean => taken.has(path) || exists(path);
    const resolved = resolveConflict(item.targetPath, policy, has);
    taken.add(resolved.path);

    items.push({
      ...item,
      targetPath: resolved.path,
      ...(resolved.action === 'skip' ? { conflict: 'exists' as const } : {}),
    });
  }

  return { ...plan, items };
}

/**
 * 执行导入。
 *
 * 返回 `AsyncIterable` 而不是 Promise：进度是**天然的流**，
 * 用生成器就不需要设计回调协议，调用方 `for await` 即可。
 *
 * 取消语义（手册 06）：已写入的文件保留，报告里列出。不回滚——
 * 回滚需要删除操作，而「删除用户刚导入的东西」风险高于「留下半个导入」。
 */
export async function* executeImport(
  importer: Importer,
  plan: ImportPlan,
  ctx: ImportContext,
  options: ExecuteOptions = {},
): AsyncGenerator<ImportEvent> {
  const startedAt = Date.now();
  const results: ImportResultItem[] = [];
  const warnings: string[] = [...plan.warnings];
  let bytes = 0;
  let cancelled = false;

  yield { type: 'start', total: plan.items.length };

  for (let index = 0; index < plan.items.length; index += 1) {
    const item = plan.items[index]!;

    // 每个循环检查取消：一个 5000 项的导入不该等到全跑完才响应。
    if (ctx.signal?.aborted) {
      cancelled = true;
      break;
    }

    try {
      const status = await writeItem(importer, item, ctx, options);
      results.push({ source: item.source, targetPath: item.targetPath, status });
      if (status !== 'skipped') bytes += item.size;
      yield { type: 'item', index, source: item.source, targetPath: item.targetPath, status };
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      results.push({
        source: item.source,
        targetPath: item.targetPath,
        status: 'failed',
        error: message,
      });
      warnings.push(`${item.source}：${message}`);
      yield {
        type: 'item',
        index,
        source: item.source,
        targetPath: item.targetPath,
        status: 'failed',
      };
    }
  }

  const report: ImportReport = {
    importerId: importer.id,
    targetDir: plan.targetDir,
    startedAt,
    finishedAt: Date.now(),
    cancelled,
    results,
    warnings,
    stats: {
      ok: results.filter((item) => SUCCESS_STATUSES.has(item.status)).length,
      skipped: results.filter((item) => item.status === 'skipped').length,
      failed: results.filter((item) => item.status === 'failed').length,
      bytes,
    },
  };

  yield { type: 'done', report };
}

/**
 * 执行选项。
 *
 * `transformNote` 是给「源格式不是 Markdown」的导入器用的（html/docx/pdf 抽文字）：
 * 引擎读原文 → 交给它转换 → 写回。这样冲突处理、进度、取消、报告全都不用重写。
 */
export interface ExecuteOptions {
  /**
   * 把源文本转成 Markdown。返回 `null` 表示跳过该项。
   *
   * 允许返回 Promise：IMP-03 的 `.tnote` 迁移在转换过程中要读图片字节
   * （解码 `data:`、复制本地文件、下载远程图），那些都是异步的。
   * 同步导入器（html/docx）不受影响 —— `await` 一个非 Promise 是空操作。
   */
  transformNote?: (raw: string, item: PlanItem) => string | null | Promise<string | null>;
  /**
   * 自定义「读源笔记」的途径（IMP-06 的 lakebook 用）。
   *
   * 默认是 `readText(item.source)`——但 `.lakebook` 的文档在 tar 包**内部**，
   * 源目录里没有那些 json 文件。`transformNote` 收到的 raw 必须从内存里的
   * Lakebook 来，而不是文件系统。
   *
   * 返回 null 表示该项跳过；抛错表示失败。
   */
  readNote?: (item: PlanItem) => Promise<string | null>;
  /**
   * 自定义附件写入（IMP-03 的 tnote 需要它）。
   *
   * 默认实现是「读源文件字节 → 写目标」，但旧版 `.tnote` 里的图片有三种来源：
   * 源目录里的本地文件、`data:` 内联、以及早已不存在的 OSS 直链。
   * 后两种用 `readBinary(item.source)` 会直接失败，所以把这一段做成可注入的。
   *
   * 返回 `false` 表示「跳过该项」（不落盘但也不算失败）；抛错表示失败。
   */
  writeAttachment?: (item: PlanItem) => Promise<boolean | void>;
}

/** 视为「写入成功」的状态集合。 */
const SUCCESS_STATUSES = new Set<ImportResultItem['status']>(['ok', 'renamed', 'overwritten']);

/** 写单项。返回实际结果状态。 */
async function writeItem(
  importer: Importer,
  item: PlanItem,
  ctx: ImportContext,
  options: ExecuteOptions,
): Promise<ImportResultItem['status']> {
  if (item.conflict === 'exists' && ctx.onConflict === 'skip') {
    return 'skipped';
  }

  if (item.kind === 'attachment') {
    const wrote = options.writeAttachment
      ? await options.writeAttachment(item)
      : await (async (): Promise<boolean> => {
          const data = await ctx.source.readBinary(item.source);
          await ctx.target.writeBinary(item.targetPath, data);
          return true;
        })();
    return wrote === false ? 'skipped' : 'ok';
  }

  const raw = options.readNote
    ? await options.readNote(item)
    : await ctx.source.readText(item.source);
  if (raw === null) return 'skipped';

  // 先把源格式转成 Markdown（html → md、docx → md…），再补 frontmatter。
  const converted = options.transformNote ? await options.transformNote(raw, item) : raw;
  if (converted === null) return 'skipped';

  // 只有 Markdown 类笔记需要补 frontmatter；导入器可以声明「我已经处理过了」。
  const content = shouldAddMeta(importer.id)
    ? withImportMeta(converted, item.source, importer.id)
    : converted;

  await ctx.target.writeText(item.targetPath, content);
  return 'ok';
}

/**
 * 哪些导入器的产物需要自动补 frontmatter。
 *
 * 排除项：
 * - `markdown`：源本来就是 Markdown，补 `source` 会污染用户的既有 frontmatter；
 * - `tnote`：迁移器自己写 `source`（旧路径更有意义）。
 */
function shouldAddMeta(importerId: string): boolean {
  return importerId !== 'markdown' && importerId !== 'tnote';
}

/** 目标文件系统的适配器工厂（把 `Vault` 包成 `TargetFs`）。 */
export function createTargetFs(vault: {
  write: (relPath: string, content: string, options?: { force?: boolean }) => Promise<unknown>;
  writeBinary: (relPath: string, data: Uint8Array) => Promise<void>;
  list: (relPath?: string) => Promise<{ path: string; kind: string }[]>;
}): TargetFs {
  return {
    async writeText(relPath, content) {
      // `force: true`：导入走自己的冲突策略（在计划阶段已判定），
      // 这里再让版本检查报错只会把「用户已经确认覆盖」变成失败。
      await vault.write(relPath, content, { force: true });
    },
    writeBinary: (relPath, data) => vault.writeBinary(relPath, data),
    async exists(relPath) {
      const dir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';
      // 目录还不存在时 `list` 会抛 ENOENT —— 那正是「目标不存在」的常见情形
      // （第一次导入时 `导入/<来源>-<日期>/` 目录还没建），必须当成 false 而不是错误。
      const entries = await vault.list(dir).catch(() => []);
      return entries.some((entry) => entry.path === relPath);
    },
  };
}
