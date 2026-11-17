/**
 * 检索器接口与 quick（纯 BM25）基线实现（RET-03）。
 *
 * 手册 08 定义了 `Retriever` 的形状，但 RET-03 只需要「能跑评测的最小实现」：
 * deep 模式（SAG2 多跳 + JEV 判定）是 RET-02 的交付，它没做完时评测必须先能跑，
 * 否则 RET-02 就没有可对照的基线。所以这里提供 **quick 基线**，
 * `Retriever` 接口则完整定义（deep 由 RET-02 填充）。
 *
 * 刻意不依赖 Electron 与 `@zznote/index` 的 worker：`Indexer` 是纯 Node 的，
 * 评测脚本直接 new 一个就能用。手册 08 明确要求「retrieval 包不依赖 Electron，
 * 这样 MCP 进程和评测脚本都能直接用」。
 */

import type { SearchScope, VaultIndexer } from '@zznote/index';

import type { EvalQuestion, EvalRun } from './metrics';

/** 检索命中。 */
export interface Hit {
  path: string;
  title: string;
  score: number;
}

/** 检索选项。 */
export interface RetrieveOptions {
  limit?: number;
  signal?: AbortSignal;
  /** 检索范围（AI-12）。缺省不限制，评测保持原行为。 */
  scope?: SearchScope;
}

/** 检索器（手册 08 的接口，deep 由 RET-02 实现）。 */
export interface Retriever {
  /** 模式标识，写进 run 的元信息。 */
  readonly mode: string;
  /** 返回按相关性降序的文件路径。 */
  retrieve(query: string, options?: RetrieveOptions): Promise<Hit[]>;
  /** 上一次调用消耗的判定调用与 token（quick 恒为 0）。 */
  stats?(): { judgeCalls: number; inputTokens: number };
}

/**
 * quick 基线：直接调索引的文件聚合检索。
 *
 * 这**就是** RET-01 交付的那条链路，不额外加任何逻辑。评测的意义在于把它当成
 * 「不可能更差的底线」——如果某个改动连它都打不过，就不该合。
 */
export class QuickRetriever implements Retriever {
  readonly mode = 'quick';

  constructor(private readonly indexer: VaultIndexer) {}

  async retrieve(query: string, options: RetrieveOptions = {}): Promise<Hit[]> {
    const limit = options.limit ?? 20;
    const hits = await this.indexer.searchFiles(query, limit, options.scope);
    return hits.map((hit) => ({ path: hit.path, title: hit.title, score: hit.score }));
  }
}

/** 一次评测的执行选项。 */
export interface RunOptions {
  /** 每题取回的文件数（默认 20，要 ≥ 10 才能算 Recall@10）。 */
  limit?: number;
  /** 单题超时（毫秒）。超时按「没命中」计入，避免一道坏题拖死整个评测。 */
  timeoutMs?: number;
  /** 进度回调（CLI 打点用）。 */
  onProgress?: (done: number, total: number, question: EvalQuestion) => void;
}

/**
 * 跑一次评测。
 *
 * 单题失败/超时**不中断整个评测**：记为「没命中」并在返回值里标记，
 * 这与导入器的「单文件失败不中断整批」是同一条原则。
 * 但失败必须被看见，所以 `failures` 单独返回而不是静默吞掉。
 */
export async function evaluate(
  retriever: Retriever,
  questions: readonly EvalQuestion[],
  options: RunOptions = {},
): Promise<{ runs: EvalRun[]; failures: { id: string; error: string }[] }> {
  const limit = options.limit ?? 20;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const runs: EvalRun[] = [];
  const failures: { id: string; error: string }[] = [];

  let done = 0;
  for (const question of questions) {
    const startedAt = performance.now();
    try {
      const hits = await withTimeout(
        retriever.retrieve(question.query, { limit }),
        timeoutMs,
        `第 ${question.id} 题超过 ${timeoutMs}ms`,
      );
      const stats = retriever.stats?.() ?? { judgeCalls: 0, inputTokens: 0 };
      runs.push({
        id: question.id,
        kind: question.kind,
        retrieved: hits.slice(0, limit).map((hit) => hit.path),
        ms: performance.now() - startedAt,
        judgeCalls: stats.judgeCalls,
        inputTokens: stats.inputTokens,
      });
    } catch (error) {
      failures.push({ id: question.id, error: (error as Error).message });
      // 仍然记一条空结果：让分母保持正确（少算一道 = 分数虚高）。
      runs.push({
        id: question.id,
        kind: question.kind,
        retrieved: [],
        ms: performance.now() - startedAt,
        judgeCalls: 0,
        inputTokens: 0,
      });
    }
    done += 1;
    options.onProgress?.(done, questions.length, question);
  }

  return { runs, failures };
}

/** 给 Promise 加超时（`AbortSignal.timeout` 不能直接包任意 Promise）。 */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  if (ms <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
