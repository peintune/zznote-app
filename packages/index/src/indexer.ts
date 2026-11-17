import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  isIgnored,
  parseFrontmatter,
  parseLinks,
  resolveInVault,
  toVaultRelative,
  type VaultChange,
} from '@zznote/core';

import { chunkMarkdown, chunkPlainText } from './chunk';
import { runIndexMigrations } from './tag-migration';
import { openIndexDatabase, indexDbPath, type OpenedIndex } from './schema';
import { isOfficeKind, isPdfKind, kindOf, readIndexable, tagsFor } from './kinds';

// 转出 `kindOf`：外部（测试、UI 的类型分派）一直从这里取。
export { kindOf } from './kinds';
import { segment } from './segment';
import { collectBacklinks, createBodyReader, type BacklinksResult } from './backlinks';
import { relatedNotes, type RelatedHitShape, type ScoreFn } from './related-notes';
import {
  IndexStore,
  type ChunkInput,
  type LinkInput,
  type SearchHit,
  type SearchScope,
  type FileSearchHit,
  type StoreStatus,
} from './store';

export type IndexPhase = 'scan' | 'cleanup' | 'index' | 'paused' | 'done';

export interface IndexProgress {
  phase: IndexPhase;
  total: number;
  processed: number;
  indexed: number;
  skipped: number;
  removed: number;
  elapsedMs: number;
}

export interface IndexerStatus extends StoreStatus {
  rebuilt: boolean;
  reason: OpenedIndex['reason'];
  paused: boolean;
}

export interface IndexerOptions {
  vaultRoot: string;
  onProgress?: (progress: IndexProgress) => void;
  /** 单个文件索引失败不中断整批；回调里不得记录用户路径（隐私规则 13）。 */
  onError?: (error: unknown) => void;
  progressEvery?: number;
}

function extractLinks(body: string): LinkInput[] {
  const links: LinkInput[] = [];
  for (const link of parseLinks(body)) {
    links.push({ target: link.target, kind: link.embed ? 'embed' : 'wiki' });
  }
  // 相对路径的 Markdown 链接；外链、锚点、data: 不进链接表。
  for (const match of body.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1] ?? '';
    if (!target || /^[a-z]+:/i.test(target) || target.startsWith('#')) continue;
    links.push({ target, kind: 'md' });
  }
  return links;
}

const EMPTY_PROGRESS: IndexProgress = {
  phase: 'done',
  total: 0,
  processed: 0,
  indexed: 0,
  skipped: 0,
  removed: 0,
  elapsedMs: 0,
};

/**
 * 增量索引器。纯 Node，可在 Electron worker、MCP 进程、评测脚本里直接跑。
 * 所有读取都先过 core.resolveInVault()，只写 `.zznote/index.sqlite`。
 */
export class VaultIndexer {
  private readonly root: string;
  private readonly dbPath: string;
  private store?: IndexStore;
  private rebuildRequired = false;
  private paused = false;
  private signal?: AbortSignal;
  private lastReason: OpenedIndex['reason'] = 'fresh';
  private lastRebuilt = false;
  private tagsChecked = false; // 标签规则迁移（IDX-03）本连接是否已处理
  private lastProgress: IndexProgress = { ...EMPTY_PROGRESS };

  constructor(private readonly options: IndexerOptions) {
    this.root = path.resolve(options.vaultRoot);
    this.dbPath = indexDbPath(this.root);
  }

  /** 版本/指纹不一致或库被删时 openIndexDatabase 会重建（rebuilt）。 */
  private ensureOpen(): IndexStore {
    if (this.store && existsSync(this.dbPath)) return this.store;
    this.store?.close();
    const opened = openIndexDatabase(this.root);
    this.store = new IndexStore(opened.db);
    this.lastReason = opened.reason;
    this.lastRebuilt = this.rebuildRequired = opened.rebuilt;
    this.tagsChecked = false;
    return this.store;
  }

  private async sync(): Promise<IndexStore> {
    const store = this.ensureOpen();
    if (this.rebuildRequired) {
      this.rebuildRequired = false;
      await this.fullReindex(store);
    }
    await this.migrateTags(store);
    return store;
  }

  /** 存量索引迁移（标签规则、PDF 正文）：每连接一次；失败不阻断索引，下次重试。 */
  private async migrateTags(store: IndexStore): Promise<void> {
    if (this.tagsChecked) return;
    this.tagsChecked = true;
    this.tagsChecked = await runIndexMigrations(store.raw, this.root, this.options.onError);
  }

  private report(progress: Omit<IndexProgress, 'elapsedMs'>, started: number): void {
    this.lastProgress = { ...progress, elapsedMs: Date.now() - started };
    this.options.onProgress?.(this.lastProgress);
  }

  private async waitIfPaused(started: number): Promise<void> {
    if (!this.paused) return;
    this.report({ ...this.lastProgress, phase: 'paused' }, started);
    while (this.paused) {
      if (this.signal?.aborted) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  private async walkFiles(dir: string, out: string[] = []): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      if (isIgnored(this.root, absolute) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await this.walkFiles(absolute, out);
      else if (entry.isFile()) out.push(toVaultRelative(this.root, absolute));
    }
    return out;
  }

  /** 单个文件：mtime+size 快路径跳过；内容 hash 相同只更新 mtime。 */
  private async indexOne(store: IndexStore, relPath: string): Promise<boolean> {
    try {
      const resolved = await resolveInVault(this.root, relPath);
      if (!resolved.exists) return false;
      const info = await stat(resolved.absolute);
      if (!info.isFile()) return false;
      const snapshot = store.getFile(relPath);
      if (snapshot && snapshot.mtime === info.mtimeMs && snapshot.size === info.size) return false;

      const kind = kindOf(relPath);

      // 文本类读文本；Office 与 PDF 抽正文；其余只索引文件名（见 `readIndexable`）。
      // 抽出的正文要参与 hash：否则「只改了 docx 内容但 mtime 没变」会被误判为未变。
      const { content, indexedText } = await readIndexable(resolved.absolute, kind);
      // 有可索引文本按文本 hash；否则用 `size:mtime`。**不读整个文件算 hash**：
      // 50MB 图片全量读一遍纯属浪费，会拖慢整批导入（E2E 暴露过），而
      // size+mtime（毫秒精度）已能覆盖「文件被替换」。
      const hash =
        indexedText !== ''
          ? createHash('sha256').update(indexedText).digest('hex')
          : `bin:${info.size}:${info.mtimeMs}`;
      if (snapshot && snapshot.hash === hash) {
        store.touchFile(relPath, info.mtimeMs, info.size);
        return false;
      }

      const frontmatter = parseFrontmatter(content);
      const title = frontmatter.known.title ?? path.basename(relPath, path.posix.extname(relPath));
      const titleSeg = segment(
        [title, ...(frontmatter.known.aliases ?? []), ...(frontmatter.known.tags ?? [])].join(' '),
      );
      // Office 与 PDF 抽出的正文统一按纯文本切块（没有 Markdown 结构）。
      const chunks = indexedText
        ? isOfficeKind(kind) || isPdfKind(kind)
          ? chunkPlainText(indexedText)
          : kind === 'md'
            ? chunkMarkdown(indexedText)
            : chunkPlainText(indexedText)
        : [];
      const chunkInputs: ChunkInput[] = chunks.map((chunk, index) => ({
        ord: index,
        headingPath: chunk.headingPath,
        text: chunk.text,
        seg: segment(chunk.text),
        titleSeg,
        headingSeg: segment(chunk.headingPath),
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        hasCode: chunk.hasCode,
      }));
      store.replaceFile(
        {
          path: relPath,
          noteId: frontmatter.known.id ?? null,
          kind,
          title,
          mtime: info.mtimeMs,
          size: info.size,
          hash,
          frontmatter: frontmatter.present ? JSON.stringify(frontmatter.data) : null,
          summary: frontmatter.known.summary ?? null,
        },
        chunkInputs,
        extractLinks(frontmatter.body),
        tagsFor(kind, frontmatter.body, frontmatter.known.tags ?? []),
      );
      return true;
    } catch (error) {
      this.options.onError?.(error);
      return false;
    }
  }

  private async fullReindex(store: IndexStore): Promise<IndexProgress> {
    const started = Date.now();
    const every = this.options.progressEvery ?? 50;
    const counters = { total: 0, processed: 0, indexed: 0, skipped: 0, removed: 0 };
    const files = await this.walkFiles(this.root);
    counters.total = files.length;
    this.report({ phase: 'scan', ...counters }, started);

    const present = new Set(files);
    for (const known of store.listFilePaths()) {
      if (!present.has(known) && store.deleteFile(known)) counters.removed += 1;
    }
    this.report({ phase: 'cleanup', ...counters }, started);

    for (const [index, relPath] of files.entries()) {
      await this.waitIfPaused(started);
      if (this.signal?.aborted) break;
      if (await this.indexOne(store, relPath)) counters.indexed += 1;
      else counters.skipped += 1;
      counters.processed = index + 1;
      if (counters.processed % every === 0 || counters.processed === counters.total) {
        this.report({ phase: 'index', ...counters }, started);
      }
    }
    store.checkpoint();
    this.report({ phase: 'done', ...counters }, started);
    return this.lastProgress;
  }

  /** 打开索引库；若版本不一致或库被删，openIndexDatabase 会重建。 */
  async open(): Promise<void> {
    this.ensureOpen();
  }

  /** 只读状态，不触发全量重建；worker 的 open 用它回报「空库已就绪」。 */
  peekStatus(): IndexerStatus {
    const store = this.ensureOpen();
    return {
      ...store.status(),
      rebuilt: this.lastRebuilt,
      reason: this.lastReason,
      paused: this.paused,
    };
  }

  /** 首次打开笔记库的全量建索引，逐批投递进度，可暂停/取消。 */
  async reindexAll(signal?: AbortSignal): Promise<IndexProgress> {
    this.signal = signal;
    const store = this.ensureOpen();
    this.rebuildRequired = false;
    // 迁移必须在扫描之前：PDF 迁移靠把 mtime 置零让快路径不命中。
    await this.migrateTags(store);
    return this.fullReindex(store);
  }

  /** watchVault() 防抖后的事件（手册 03：500ms）。 */
  async applyChanges(changes: VaultChange[]): Promise<void> {
    const store = await this.sync();
    for (const change of changes) {
      const relPath = change.relative.replace(/\\/g, '/');
      if (change.type === 'unlink' || change.type === 'unlinkDir') {
        const prefix = `${relPath}/`;
        for (const known of store.listFilePaths()) {
          if (known === relPath || (change.type === 'unlinkDir' && known.startsWith(prefix))) {
            store.deleteFile(known);
          }
        }
      } else if (change.type === 'add' || change.type === 'change') {
        await this.indexOne(store, relPath);
      }
    }
  }

  async updateFile(relPath: string): Promise<boolean> {
    return this.indexOne(await this.sync(), relPath);
  }

  async removeFile(relPath: string): Promise<boolean> {
    return (await this.sync()).deleteFile(relPath);
  }

  async search(query: string, limit = 20, scope?: SearchScope): Promise<SearchHit[]> {
    return (await this.sync()).search(query, limit, scope);
  }

  /** 文件级全文检索（RET-01）。 */
  async searchFiles(query: string, limit = 30, scope?: SearchScope): Promise<FileSearchHit[]> {
    const store = this.ensureOpen();
    return store.searchFiles(query, limit, scope);
  }

  /**
   * 一个词在多少个块里出现（RET-02 的扩展词算 IDF 用）。
   *
   * 直接读 `term_df` 表而不是估算：那列本来就为 BM25 维护着，
   * 估算出来的 IDF 会让扩展词权重失真。
   */
  async documentFrequency(term: string): Promise<number> {
    const store = await this.sync();
    return store.termDf(term);
  }

  /** 文件名模糊搜索（RET-01），两字中文走 LIKE 降级。 */
  async searchFileNames(query: string, limit = 20): Promise<{ path: string; title: string }[]> {
    const store = this.ensureOpen();
    return store.searchFileNames(query, limit);
  }

  /** 全部文件路径，供 Cmd+P 的初始列表。 */
  async listPaths(limit = 500): Promise<{ path: string; title: string }[]> {
    const store = this.ensureOpen();
    return store.listPaths(limit);
  }

  /**
   * 反向链接（ED-05）：谁链接到了这篇笔记，以及谁只是提到了它。
   * 流程（粗筛 + 回原文精确判定）见 `backlinks.ts`。
   */
  async backlinks(
    relPath: string,
    phrases: readonly string[] = [],
    limit = 200,
  ): Promise<BacklinksResult> {
    // 读正文的闭包按需建：`this.root` 在字段初始化阶段还没赋值。
    const readBody = createBodyReader(this.options.vaultRoot);
    return collectBacklinks(this.ensureOpen(), readBody, relPath, phrases, limit);
  }

  async allTags(limit = 500): Promise<{ tag: string; count: number }[]> {
    return this.ensureOpen().allTags(limit);
  }
  async filesByTag(tag: string, limit = 200): Promise<{ path: string; title: string }[]> {
    return this.ensureOpen().filesByTag(tag, limit);
  }
  async tagsOf(relPath: string): Promise<string[]> {
    return this.ensureOpen().tagsOf(relPath);
  }

  /** 相关笔记（AI-07）；组合逻辑与打分注入见 `related-notes.ts`。 */
  related(relPath: string, title: string, score: ScoreFn, limit = 10): RelatedHitShape[] {
    return relatedNotes(this.ensureOpen(), relPath, title, score, limit);
  }

  async status(): Promise<IndexerStatus> {
    const store = await this.sync();
    return {
      ...store.status(),
      rebuilt: this.lastRebuilt,
      reason: this.lastReason,
      paused: this.paused,
    };
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  close(): void {
    this.store?.close();
    this.store = undefined;
  }
}
