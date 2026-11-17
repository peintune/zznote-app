/**
 * PDF 正文抽取（AI-13）。
 *
 * 实测依据与选型见 ADR 0068。这里只写**为什么这样用**。
 *
 * ## 为什么在 `index` 而不是 `core`
 *
 * `core` 的 `extractByExtension` 是同步纯函数（docx/xlsx/pptx 都是 zip + XML）。
 * PDF 解析是异步的、要加载 1.7MB 的解析器，放进 `core` 会让每个只要路径守卫的调用方
 * （MCP、评测）都背上它。`index` 才是「把文件变成可检索文本」的那一层。
 *
 * ## 三道护栏
 *
 * 1. **大小上限**：超过 `MAX_PDF_BYTES` 的不抽。真实库里最大的 PDF 是 142MB，实测能抽
 *    （440ms、峰值 430MB），但索引是**后台批量**操作，一个文件吃 430MB 内存会和用户正在
 *    编辑的应用抢资源。这是「为了不拖慢前台」的取舍，不是「抽不出来」。
 * 2. **超时**：一个卡住的 PDF 不能让整个索引卡住。超时后放弃这个文件，只索引文件名。
 * 3. **不抛错**：损坏、加密、不是 PDF（真实库里有一个 `.pdf` 其实是 HTML）都返回空串。
 *    与 `extractOfficeText` 同一语义：抽不出正文 → 降级为「只有文件名」。
 *
 * ## 扫描件
 *
 * 没有文字层的 PDF（扫描件）抽出来是空的，**这不是错误**，也不会在这里尝试 OCR。
 * 实测抽样 60 个里 3 个（5%）是这种。它们仍然能按文件名找到。
 */

import { readFile, stat } from 'node:fs/promises';

import type { DatabaseSync } from 'node:sqlite';

/** 超过这个大小的 PDF 不抽正文（见文件头第 1 条）。 */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

/** 单个 PDF 的抽取时限。实测 p95 约 0.3 秒、最慢 0.7 秒，30 秒留足了慢盘与大文件的余量。 */
export const PDF_TIMEOUT_MS = 30_000;

/** 抽出的文字上限。一份 29 页的论文约 8 万字；上限只是防止畸形文件把索引撑爆。 */
export const MAX_PDF_CHARS = 2_000_000;

/** 抽取结果。 */
export interface PdfText {
  text: string;
  /** 为什么是空的（`text` 非空时为 undefined）。给日志与测试看，不给用户看。 */
  skipped?: 'too-large' | 'timeout' | 'unreadable' | 'no-text-layer';
}

/**
 * 抽 PDF 正文。永不抛错。
 *
 * 动态 `import('unpdf')`：解析器 1.7MB，只有真的遇到 PDF 时才加载，
 * 没有 PDF 的笔记库不付这笔启动成本。
 */
export async function extractPdfText(absolute: string): Promise<PdfText> {
  try {
    const info = await stat(absolute);
    if (info.size > MAX_PDF_BYTES) return { text: '', skipped: 'too-large' };

    const bytes = await readFile(absolute);
    const outcome = await withTimeout(parse(new Uint8Array(bytes)), PDF_TIMEOUT_MS);
    if (outcome === 'timeout') return { text: '', skipped: 'timeout' };

    // 空白折叠成单个空格：PDF 的换行是版面换行，不是语义换行，
    // 保留会让一句话被切成几行，影响分块与片段显示。
    const text = outcome.replace(/\s+/g, ' ').trim().slice(0, MAX_PDF_CHARS);
    return text === '' ? { text: '', skipped: 'no-text-layer' } : { text };
  } catch {
    return { text: '', skipped: 'unreadable' };
  }
}

async function parse(data: Uint8Array): Promise<string> {
  const { extractText } = await import('unpdf');
  // 直接传字节而不是自己 `getDocumentProxy`：`extractText` 内部的 `withDocument`
  // 会在 `finally` 里 `loadingTask.destroy()`，页面与字体缓存不会随批量索引累积。
  // 自己持有文档就得自己记得销毁，漏一次就是一份泄漏的文档。
  const result = await extractText(data, { mergePages: true });
  return result.text;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * PDF 正文抽取规则的版本。抽取规则（大小上限、折叠方式、换解析库）任何变化都要 +1。
 *
 * 与标签规则迁移（`tag-migration.ts`）同一个思路：版本号存在 `meta` 表，
 * 打开库时比对，落后了就迁移一次。
 */
export const PDF_TEXT_VERSION = 1;

const META_KEY = 'pdf_text_version';

/**
 * 让升级之前已经入库的 PDF 在下次扫描时被**重新读取**。
 *
 * ## 为什么需要
 *
 * 升级前 PDF 以 `bin:size:mtime` 为变化判据、没有任何正文块。增量索引按 `mtime+size`
 * 判断文件有没有变，没变的直接跳过——所以不处理的话，升级之后这些 PDF **永远不会**被抽取，
 * 这个功能对已有的库等于没做。（实测用户的库里有 2249 个这样的 PDF。）
 *
 * ## 做法：只把 PDF 的 mtime 置零
 *
 * 不删库、不删块，只让 `mtime+size` 快路径对这些 PDF **不再命中**，扫描时自然重读并抽取。
 * 一个 UPDATE，毫秒级；真正的抽取成本分摊在后续的正常扫描里（后台、逐个文件）。
 * 抽取失败的 PDF（扫描件、损坏）重新读一次后会恢复正常的 mtime，下次不会再读。
 *
 * 只动 `kind = 'pdf'`，且只动**没有任何块**的：已经有正文的 PDF 不受影响。
 * 迁移成功才写版本号；中途失败版本号不动，下次打开重试。
 *
 * @returns 被标记为「需要重读」的 PDF 数量；已是最新版本返回 0。
 */
export function markPdfsForReextraction(db: DatabaseSync): number {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_KEY);
  const stored = typeof row?.value === 'string' ? Number(row.value) : 0;
  if (stored >= PDF_TEXT_VERSION) return 0;

  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `UPDATE files SET mtime = 0
          WHERE kind = 'pdf'
            AND NOT EXISTS (SELECT 1 FROM chunks WHERE chunks.file_id = files.id)`,
      )
      .run();
    db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)').run(
      META_KEY,
      String(PDF_TEXT_VERSION),
    );
    db.exec('COMMIT');
    return Number(result.changes);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
