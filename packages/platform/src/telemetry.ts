/**
 * 遥测上报队列（PLT-02，从 pasteguana `platform-reporting.js` 的队列部分移植）。
 *
 * ## 三条必须有行为
 *
 * 1. **默认关闭，用户开启后才上报**（手册 10「新 SDK 遥测默认关闭」）。
 * 2. **离线时排队，最多 100 条**，按指数退避重试，最长 15 分钟一次。
 * 3. **关闭遥测时立刻清空队列**——这不只是「不再上报」，还必须**删掉已排队的**，
 *    否则用户关了开关，下次启动还是会把之前攒的发出去。
 *
 * ## 不做的事
 *
 * - 不重放磁盘上的原始请求体：旧实现只从**白名单重建**（见 `restore()`），
 *   防止「用户改了 JSON 文件把任意内容塞进上报」。
 * - 不记录安装 UUID 之外的任何持久标识。
 */

import { randomUUID } from 'node:crypto';

import {
  MAX_BATCH,
  MAX_QUEUE,
  sanitizeEvent,
  validateEvent,
  type TelemetryBatch,
  type TelemetryEvent,
  type TelemetryEventName,
  type TelemetryEvents,
} from './telemetry-events';

/** 上报器的最小接口。 */
export type TelemetrySender = (batch: TelemetryBatch) => Promise<void>;

/** 持久化接口（注入便于测试；生产用文件）。 */
export interface TelemetryStore {
  load(): { installationId: string; queue: TelemetryEvent[]; batchId?: string; batchSize?: number };
  save(state: {
    installationId: string;
    queue: TelemetryEvent[];
    batchId?: string;
    batchSize?: number;
  }): void;
}

/** 队列选项。 */
export interface TelemetryOptions {
  store: TelemetryStore;
  sender: TelemetrySender;
  /** 遥测是否开启（默认关闭）。 */
  enabled?: boolean;
  installationId?: () => string;
  /** 应用版本（用于批次元信息）。 */
  appVersion: string;
  /** 平台信息。 */
  system?: { platform: string; arch: string; osVersion: string };
  /** 定时器注入（测试用）。 */
  schedule?: (callback: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

/** 退避序列（毫秒）：1s → 5s → 30s → 2min → 5min → 15min（封顶）。 */
const BACKOFF = [1_000, 5_000, 30_000, 120_000, 300_000, 900_000];

/** 遥测队列。 */
export class Telemetry {
  private installationId: string;
  private queue: TelemetryEvent[] = [];
  private enabled: boolean;
  private closed = false;
  private failures = 0;
  private timer: unknown = null;
  private batch: { id: string; size: number } | null = null;
  private flushing = false;
  private generation = 0;

  constructor(private readonly options: TelemetryOptions) {
    const loaded = options.store.load();
    this.installationId =
      (options.enabled ? options.installationId?.() : undefined) ||
      loaded.installationId ||
      randomUUID();
    // 只恢复**结构与字段值都合法**的事件：磁盘内容不可信。
    this.queue = loaded.queue
      .filter((event) => isRestorable(event))
      .map((event) => ({ ...sanitizeEvent(event.name, event.props)!, time: event.time }))
      .slice(-MAX_QUEUE);
    if (
      loaded.batchId &&
      /^[a-f0-9-]{36}$/i.test(loaded.batchId) &&
      Number.isInteger(loaded.batchSize) &&
      loaded.batchSize! > 0 &&
      loaded.batchSize! <= MAX_BATCH &&
      loaded.batchSize! <= this.queue.length &&
      this.queue.length === loaded.queue.length
    )
      this.batch = { id: loaded.batchId, size: loaded.batchSize! };
    this.enabled = options.enabled === true;
    // **关闭时不落盘**：说了关就真的不写。
    // 无条件 persist 会创建一个空文件，用户看到 `telemetry.json` 会觉得
    // 「明明关了还在写」（单测抓到的）。
    if (this.enabled) this.persist();
  }

  /** 当前状态（界面展示「遥测：已开启/已关闭，待上报 3 条」）。 */
  status(): { enabled: boolean; queued: number; installationId: string } {
    return {
      enabled: this.enabled,
      queued: this.queue.length,
      installationId: this.installationId,
    };
  }

  /**
   * 记录一个事件。
   *
   * 关闭状态下**什么都不做**（连排队都不排）：排队再清空的实现有竞态，
   * 直接不记录最简单也最安全。
   */
  record<N extends TelemetryEventName>(name: N, props: TelemetryEvents[N]): void {
    if (!this.enabled || this.closed) return;

    const event = sanitizeEvent(name, props);
    if (!event || !validateEvent(event)) return;

    this.queue.push(event);
    // 超限时丢**最旧**的：近期事件对诊断更有价值。
    if (this.queue.length > MAX_QUEUE) {
      // 已发送但尚未确认的批次必须保持内容稳定，避免幂等键对应不同事件。
      if (this.batch) this.queue.splice(this.batch.size, 1);
      else this.queue = this.queue.slice(-MAX_QUEUE);
    }
    this.persist();
    this.scheduleFlush(0);
  }

  /** 打开/关闭遥测。关闭时**立刻清空队列并落盘**。 */
  setEnabled(enabled: boolean): void {
    this.generation++;
    this.enabled = enabled;
    if (enabled) {
      this.installationId = this.options.installationId?.() ?? this.installationId;
      this.persist();
    } else this.batch = null;
    if (!enabled) {
      this.queue = [];
      this.failures = 0;
      this.cancelTimer();
      // 落盘是必须的：否则下次启动会把内存里已清掉的队列从磁盘读回来。
      this.persist();
    }
  }

  /** 立刻尝试上报（用户点「立即发送」或在退出前调用）。 */
  async flush(): Promise<void> {
    if (!this.enabled || this.closed || this.flushing || this.queue.length === 0) return;

    this.flushing = true;
    const g = this.generation;
    if (!this.batch)
      this.batch = { id: randomUUID(), size: Math.min(this.queue.length, MAX_BATCH) };
    this.persist();
    const batch = this.queue.slice(0, this.batch.size);
    try {
      await this.options.sender({
        batch_id: this.batch.id,
        events: batch,
      });
      if (g !== this.generation || this.closed) return;
      this.batch = null;
      // 成功后只删掉这一批（期间的其它事件要保留）。
      this.queue = this.queue.slice(batch.length);
      this.failures = 0;
      this.persist();
      if (this.queue.length > 0) this.scheduleFlush(0);
    } catch {
      if (g !== this.generation || this.closed) return;
      this.failures += 1;
      this.scheduleFlush(this.nextDelay());
    } finally {
      this.flushing = false;
      if (g !== this.generation && this.enabled && this.queue.length) this.scheduleFlush(0);
    }
  }

  /** 关闭：清定时器，尝试最后一次上报（不等待）。 */
  close(): void {
    this.closed = true;
    this.cancelTimer();
    // 退出前的最后一次上报是「尽力而为」：不等待也不重试。
    void this.flush().catch(() => undefined);
  }

  private nextDelay(): number {
    return BACKOFF[Math.min(this.failures, BACKOFF.length - 1)] ?? BACKOFF.at(-1)!;
  }

  private scheduleFlush(delay: number): void {
    if (this.closed || !this.enabled) return;
    this.cancelTimer();
    const schedule = this.options.schedule ?? ((callback, ms) => setTimeout(callback, ms));
    this.timer = schedule(() => {
      this.timer = null;
      void this.flush().catch(() => undefined);
    }, delay);
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    const cancel =
      this.options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    cancel(this.timer);
    this.timer = null;
  }

  private persist(): void {
    this.options.store.save({
      installationId: this.installationId,
      queue: this.queue,
      ...(this.batch ? { batchId: this.batch.id, batchSize: this.batch.size } : {}),
    });
  }
}

/**
 * 从磁盘恢复时的事件校验。
 *
 * 旧实现只从白名单**重建**（丢弃原始请求体）；这里同样只保留
 * 「事件名与字段值都过白名单」的条目，绝不重放磁盘上的任意内容。
 */
function isRestorable(value: unknown): value is TelemetryEvent {
  if (typeof value !== 'object' || value === null) return false;
  const event = value as Partial<TelemetryEvent>;
  if (typeof event.name !== 'string' || typeof event.time !== 'string') return false;
  // 时间必须是可解析的 ISO，否则排序与去重都会乱。
  if (Number.isNaN(Date.parse(event.time))) return false;

  const sanitized = sanitizeEvent(event.name, event.props);
  if (!sanitized) return false;
  return validateEvent({ ...sanitized, time: event.time });
}

/** 基于文件的存储实现（生产用）。 */
export function createFileStore(
  read: () => string | null,
  write: (content: string) => void,
): TelemetryStore {
  return {
    load() {
      const raw = read();
      if (!raw) return { installationId: '', queue: [] };
      try {
        const parsed = JSON.parse(raw) as {
          installationId?: unknown;
          queue?: unknown;
          batchId?: unknown;
          batchSize?: unknown;
        };
        return {
          installationId: typeof parsed.installationId === 'string' ? parsed.installationId : '',
          queue: Array.isArray(parsed.queue) ? (parsed.queue as TelemetryEvent[]) : [],
          ...(typeof parsed.batchId === 'string' && typeof parsed.batchSize === 'number'
            ? { batchId: parsed.batchId, batchSize: parsed.batchSize }
            : {}),
        };
      } catch {
        // 文件坏了就从零开始，不要把异常抛到启动路径上。
        return { installationId: '', queue: [] };
      }
    },
    save(state) {
      write(JSON.stringify(state));
    },
  };
}
