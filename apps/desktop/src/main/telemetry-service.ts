/**
 * 遥测的主进程接线（PLT-05）。
 *
 * `@zznote/platform` 的 `Telemetry` 是纯逻辑（队列 + 白名单 + 退避），
 * 这里补上三件只有主进程能做的事：
 *
 * 1. **决定存哪**：`userData/telemetry.json`（0o600，不进笔记库）；
 * 2. **决定发到哪**：平台的上报接口，带 `X-App-Version`；
 * 3. **提供「打点」的便利函数**：把业务事件转成白名单里的事件。
 *
 * ## 默认关闭，且关闭时**不创建任何文件**
 *
 * 手册 10 要求「遥测默认关闭」。如果关闭状态下也写一个空的 `telemetry.json`，
 * 用户会觉得「说了关还在写盘」。所以这里只有开启时才落盘。
 */

import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  Telemetry,
  createFileStore,
  sanitizeStack,
  sizeBucket,
  type PlatformConfig,
  type TelemetryBatch,
  type TelemetryEvents,
  type TelemetryEventName,
} from '@zznote/platform';

/** 上报文件名（放 `userData`，不进笔记库）。 */
const FILE_NAME = 'telemetry.json';

/** 构造结果。 */
export interface TelemetryHandle {
  telemetry: Telemetry;
  /** 打点（白名单外的字段会被 `Telemetry` 丢弃）。 */
  track: <N extends TelemetryEventName>(name: N, props: TelemetryEvents[N]) => void;
  /** 报告一个错误（自动脱敏堆栈）。 */
  trackError: (input: { code: string; module: string; error: unknown }) => void;
  /** 开关。 */
  setEnabled: (enabled: boolean) => void;
  /** 当前状态。 */
  status: () => { enabled: boolean; queued: number; installationId: string };
}

/**
 * 创建遥测。
 *
 * `initialEnabled` 由设置决定（默认 false）。注意关闭时我们不创建文件——
 * 这一点在 `enabled` 为 false 时通过「延迟到第一次 record 才落盘」实现，
 * 而 `record` 在关闭时不做事，所以实际上永远不会创建。
 */
export function createTelemetry(options: {
  userDataDir: string;
  appVersion: string;
  platform?: string;
  arch?: string;
  osVersion?: string;
  initialEnabled?: boolean;
  /** 平台配置；不传则只排队不上报（离线/未配置环境）。 */
  platformConfig?: PlatformConfig;
  /** 注入 fetch（测试用）。 */
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}): TelemetryHandle {
  const file = path.join(options.userDataDir, FILE_NAME);

  const store = createFileStore(
    () => {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    },
    (content) => {
      // 遥测数据可能有多个事件，用原子写避免崩溃时留下半个 JSON。
      const temp = `${file}.tmp`;
      writeFileSync(temp, content, { mode: 0o600 });
      renameSync(temp, file);
    },
  );

  const telemetry = new Telemetry({
    store,
    appVersion: options.appVersion,
    enabled: options.initialEnabled === true,
    sender: buildSender(options),
  });

  return {
    telemetry,
    track: (name, props) => telemetry.record(name, props),
    trackError: ({ code, module, error }) => {
      telemetry.record('error', {
        code,
        module,
        // 堆栈必须脱敏：原始堆栈含用户路径。
        frames: sanitizeStack(error instanceof Error ? error.stack : String(error)),
      });
    },
    setEnabled: (enabled) => telemetry.setEnabled(enabled),
    status: () => telemetry.status(),
  };
}

/**
 * 构造发送器。
 *
 * 没有 `platformConfig` 时返回一个**只丢弃**的发送器：
 * 环境未配置（开发/离线）时不该让队列无限增长，也不该报错。
 */
function buildSender(options: {
  appVersion: string;
  platformConfig?: PlatformConfig;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}): (batch: TelemetryBatch) => Promise<void> {
  const config = options.platformConfig;
  if (!config) {
    // 未配置上报地址：直接成功并丢弃（`Telemetry` 会把它从队列移除）。
    return async () => undefined;
  }

  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const url = `${config.baseUrl.replace(/\/+$/, '')}/${config.product}/telemetry`;

  return async (batch) => {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-App-Version': options.appVersion,
        ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
      },
      body: JSON.stringify(batch),
    });
    // 4xx 说明请求本身有问题（重试也没用），当作成功丢掉；5xx 才重试。
    if (!response.ok && response.status >= 500) {
      throw new Error(`telemetry ${response.status}`);
    }
  };
}

/**
 * 冷启动耗时。
 *
 * 从进程启动到窗口 ready。`process.uptime()` 是进程内的高精度起点，
 * 比 `Date.now()` 减去某个时间戳可靠（不受系统时间调整影响）。
 */
export function coldStartMs(): number {
  return Math.round(process.uptime() * 1000);
}

/** 生成事件批次 id（服务端用于去重）。 */
export function newBatchId(): string {
  return randomUUID();
}

export { sizeBucket };
