/**
 * AI 任务队列（AI-01，按手册 07 重写）。
 *
 * 旧实现 `ai-tasks.js` 与 history/repository/settings 强耦合，整段搬会拖进一堆
 * 剪贴板时代的依赖。这里只保留手册要求的语义：
 *
 * - **并发上限 2 + 排队上限 8**：本地模型跑不了更多并行，无上限排队只会让用户
 *   排到几百位还看不到希望。
 * - **优先级**：界面交互（`interactive`）高于后台整理（`background`）。
 *   后台任务永远排在交互任务后面——用户点了「润色」却在等标签建议跑完，不可接受。
 * - **可取消**：每个任务一个 `AbortController`，取消要真的中断 HTTP 请求。
 * - **关闭时拒绝新任务**：应用退出后还接着发请求，是旧版的内存泄漏来源。
 */

import type { GenerateOptions, GenerateResult } from './provider';
import { generate } from './provider';

/** 任务优先级。 */
export type Priority = 'interactive' | 'background';

/** 一个排队中的任务。 */
export interface AiJob {
  id: string;
  priority: Priority;
  /** 提交顺序（同优先级内 FIFO）。 */
  seq: number;
}

/** 队列状态（供界面展示「还有几个在排队」）。 */
export interface QueueStatus {
  running: number;
  queued: number;
  /** 已完成/失败/取消的累计数。 */
  finished: number;
}

/** 任务结果。 */
export type JobOutcome =
  | { status: 'done'; result: GenerateResult }
  | { status: 'failed'; error: string }
  | { status: 'cancelled' };

/** 并发与排队上限（手册 07）。 */
export const MAX_RUNNING = 2;
export const MAX_QUEUED = 8;

interface Pending {
  job: AiJob;
  options: GenerateOptions;
  controller: AbortController;
  resolve: (outcome: JobOutcome) => void;
}

/**
 * 队列。
 *
 * 故意**不缓存结果**：同样的问题连问两次应该真的问两次（用户可能就是想重试）。
 * 旧版有 `cached` 分支，那是为了「同一问题重发不重复扣费」，属于计费层的职责，
 * 不该混进队列。
 */
export class AiQueue {
  private pending: Pending[] = [];
  /** 运行中的任务 id → 它的 controller（取消时要 abort 它）。 */
  private readonly inflight = new Map<string, AbortController>();
  private running = new Set<string>();
  private finished = 0;
  private seq = 0;
  private closed = false;

  constructor(
    private readonly provider: (options: GenerateOptions) => Promise<GenerateResult> = generate,
    private readonly limits: { running: number; queued: number } = {
      running: MAX_RUNNING,
      queued: MAX_QUEUED,
    },
  ) {}

  status(): QueueStatus {
    return { running: this.running.size, queued: this.pending.length, finished: this.finished };
  }

  /**
   * 提交一个任务。
   *
   * 返回 Promise 而不是事件流：调用方 `await` 拿到最终结果即可，
   * 中间的流式增量通过 `options.onText` 走。
   */
  submit(
    options: GenerateOptions,
    meta: { id?: string; priority?: Priority } = {},
  ): { id: string; outcome: Promise<JobOutcome> } {
    if (this.closed) {
      return {
        id: meta.id ?? '',
        outcome: Promise.resolve({ status: 'failed', error: '应用正在关闭。' } as JobOutcome),
      };
    }

    this.seq += 1;
    const id = meta.id ?? `job-${this.seq}`;

    // 排队满：立刻失败而不是继续堆。继续堆的话用户只会看到进度条永远不动。
    if (this.pending.length >= this.limits.queued) {
      return {
        id,
        outcome: Promise.resolve({
          status: 'failed',
          error: `最多同时生成 ${this.limits.running} 项并排队 ${this.limits.queued} 项，请稍后再试。`,
        } as JobOutcome),
      };
    }

    const controller = new AbortController();
    // 调用方可能自带 signal，两个要联动（任一取消都要中断）。
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    const outcome = new Promise<JobOutcome>((resolve) => {
      this.pending.push({
        job: { id, priority: meta.priority ?? 'interactive', seq: this.seq },
        options: { ...options, signal: controller.signal },
        controller,
        resolve,
      });
    });

    this.drain();
    return { id, outcome };
  }

  /**
   * 取消一个任务。
   *
   * 排队中的直接出队并 resolve；**运行中的要真的 abort 底层请求**。
   * 早先这里对运行中的只返回 false 不 abort —— 结果是界面上「取消」按钮
   * 对正在跑的请求完全无效，用户只能等它跑完（单测抓到的）。
   *
   * 返回「是否找到了这个任务」（排队或运行中都算找到）。
   */
  cancel(id: string): boolean {
    const index = this.pending.findIndex((item) => item.job.id === id);
    if (index >= 0) {
      const [item] = this.pending.splice(index, 1);
      item?.controller.abort();
      item?.resolve({ status: 'cancelled' });
      return true;
    }

    const running = this.inflight.get(id);
    if (running) {
      running.abort();
      return true;
    }
    return false;
  }

  /** 取消全部（应用退出前调用）。 */
  cancelAll(): void {
    for (const item of this.pending.splice(0)) {
      item.controller.abort();
      item.resolve({ status: 'cancelled' });
    }
  }

  /** 关闭：拒绝新任务并取消所有排队的（运行中的让它自然结束或由调用方 abort）。 */
  close(): void {
    this.closed = true;
    this.cancelAll();
  }

  /** 取出优先级最高的下一个任务并执行，直到并发满或队列空。 */
  private drain(): void {
    while (this.running.size < this.limits.running && this.pending.length > 0) {
      const next = this.takeNext();
      if (!next) return;
      void this.run(next);
    }
  }

  /**
   * 取下一个任务。
   *
   * 排序键是 `(priority, seq)`：交互永远在后台前面，同优先级内先来先服务。
   * 用一次线性扫描而不是排序：队列上限只有 8，排序的开销不值得。
   */
  private takeNext(): Pending | undefined {
    if (this.pending.length === 0) return undefined;
    let bestIndex = 0;
    for (let index = 1; index < this.pending.length; index += 1) {
      const candidate = this.pending[index]!;
      const best = this.pending[bestIndex]!;
      const candidateRank = candidate.job.priority === 'interactive' ? 0 : 1;
      const bestRank = best.job.priority === 'interactive' ? 0 : 1;
      if (
        candidateRank < bestRank ||
        (candidateRank === bestRank && candidate.job.seq < best.job.seq)
      ) {
        bestIndex = index;
      }
    }
    return this.pending.splice(bestIndex, 1)[0];
  }

  private async run(item: Pending): Promise<void> {
    this.running.add(item.job.id);
    this.inflight.set(item.job.id, item.controller);
    try {
      if (item.controller.signal.aborted) {
        item.resolve({ status: 'cancelled' });
        return;
      }
      const result = await this.provider(item.options);
      item.resolve({ status: 'done', result });
    } catch (error) {
      if (item.controller.signal.aborted) {
        item.resolve({ status: 'cancelled' });
      } else {
        // 只透出 message：堆栈里有本地路径，且对用户没有意义。
        item.resolve({
          status: 'failed',
          error: error instanceof Error ? error.message : 'AI 调用失败。',
        });
      }
    } finally {
      this.running.delete(item.job.id);
      this.inflight.delete(item.job.id);
      this.finished += 1;
      this.drain();
    }
  }
}
