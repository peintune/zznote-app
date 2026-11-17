/**
 * 导入服务（IMP-01）。
 *
 * 为什么在主进程跑而不是 worker：
 * - 导入是**用户主动发起的、有明确结束**的操作，不像索引那样常驻；
 * - 它要写笔记库（Node fs），renderer 做不到；
 * - 单次导入通常几百到几千个文件，跑在主进程会让界面短暂卡顿——但 `run` 的每一步
 *   都有 await，事件循环仍能处理渲染；真要搬进 worker 应该等有实测卡顿证据再做。
 *   （索引必须搬 worker 是因为它持续占用 SQLite，性质不同。）
 */

import { createDirectorySource, registerBuiltinImporters, type Importer } from '@zznote/importers';
import {
  applyConflictPolicy,
  createTargetFs,
  getImporter,
  listImporters,
  type ImportContext,
  type ImportPlan,
} from '@zznote/importers';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { activeVault } from './vault-service';

/**
 * 注册内置导入器（幂等）。
 *
 * 真正的注册清单在 `@zznote/importers` 的 `registerBuiltinImporters`——
 * 那是「产品决策」（展示顺序），不属于主进程。这里只保证「只注册一次」：
 * 注册表会拒绝重复 id，而 `app.whenReady` 在测试里可能被触发多次。
 */
let registered = false;
export function ensureBuiltinImporters(): void {
  if (registered) return;
  registered = true;
  registerBuiltinImporters();
}

/** 序列化导入器清单（IPC 只传纯数据，不能把函数送过去）。 */
export function serializeImporters(): {
  id: string;
  label: string;
  description: string;
  acceptsDirs: boolean;
  acceptsUrl: boolean;
  extensions: string[];
  pro: boolean;
}[] {
  return listImporters().map((importer: Importer) => ({
    id: importer.id,
    label: importer.label,
    description: importer.description,
    acceptsDirs: importer.accepts.dirs === true,
    acceptsUrl: importer.accepts.url === true,
    extensions: importer.accepts.extensions ?? [],
    pro: importer.pro,
  }));
}

/** 取导入器，找不到就报明确错误。 */
function requireImporter(id: string): Importer {
  const importer = getImporter(id);
  if (!importer) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, `未注册的导入器：${id}`);
  }
  return importer;
}

/** 构造导入上下文。 */
function buildContext(input: {
  importerId: string;
  sourceDir: string;
  targetDir: string;
  onConflict: 'skip' | 'rename' | 'overwrite';
}): ImportContext {
  const vault = activeVault();
  if (!vault) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '尚未打开笔记库');
  }
  return {
    source: createDirectorySource(input.sourceDir),
    target: createTargetFs(vault),
    targetDir: input.targetDir,
    onConflict: input.onConflict,
  };
}

/** `import.scan`：只分析，不写盘。 */
export async function scanImport(input: {
  importerId: string;
  sourceDir: string;
  targetDir: string;
  onConflict: 'skip' | 'rename' | 'overwrite';
}): Promise<ImportPlan> {
  const importer = requireImporter(input.importerId);
  const ctx = buildContext(input);

  // 冲突标记已经在 scan 里算好；这里不再按策略改名——
  // 预览要展示「理想路径 + 冲突数量」，用户选了策略后才在 run 里执行改名。
  return importer.scan(ctx);
}

/**
 * `import.run`：真正执行。
 *
 * 计划在服务端**重新 scan 一次**，而不是让 renderer 把计划传回来：
 * - 计划可能是几分钟前的，期间用户可能在笔记库里新建了同名文件；
 * - 计划里的 `targetPath` 由源目录内容算出，让 renderer 传回来等于允许它指定任意写入路径。
 * 代价是多读一遍源目录（几十毫秒级），换来「写入路径完全由主进程决定」。
 */
export async function runImport(input: {
  importerId: string;
  sourceDir: string;
  targetDir: string;
  onConflict: 'skip' | 'rename' | 'overwrite';
}): Promise<{ report: Awaited<ReturnType<typeof collectReport>> }> {
  const importer = requireImporter(input.importerId);
  const ctx = buildContext(input);

  const plan = await importer.scan(ctx);
  const resolved = applyConflictPolicy(plan, input.onConflict, (relPath) => {
    // 冲突判定用「是否已存在」，这里给一个同步占位：真正的存在性检查在 scan 里做过了。
    // `applyConflictPolicy` 需要同步谓词，而 `exists` 是异步的，因此用 plan 里的标记。
    return plan.items.some((item) => item.targetPath === relPath && item.conflict === 'exists');
  });

  const report = await collectReport(importer, resolved, ctx);

  // 导入完成后索引会自动跟上：`index-service` 订阅了 `watchVault()`，
  // 写文件产生的 chokidar 事件会走增量索引（IDX-01）。
  // 这里**刻意不主动调索引**：批量导入几千个文件时，逐文件通知索引会让
  // worker 队列堆积；让 watcher 的防抖自然合并反而更快。
  return { report };
}

/** 消费 `run` 的事件流，只留最终报告。 */
async function collectReport(
  importer: Importer,
  plan: ImportPlan,
  ctx: ImportContext,
): Promise<{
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
}> {
  let report: Awaited<ReturnType<typeof collectReport>> | null = null;

  // 必须走 `importer.run` 而不是直接 `executeImport`：
  // 每个导入器在 `run` 里包了一层自己的转换（html → Markdown、docx → Markdown、
  // pdf 占位笔记）。直接调 `executeImport` 会绕过它们，结果是「HTML 原文被当成
  // Markdown 写进笔记」——E2E 抓到的真实 bug。
  for await (const event of importer.run(plan, ctx)) {
    if (event.type === 'done') {
      report = event.report;
    }
  }

  if (!report) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, '导入未产出报告');
  }
  return report;
}
