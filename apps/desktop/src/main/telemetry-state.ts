/**
 * 遥测实例的持有者（PLT-05）。
 *
 * 单独一个模块而不是放在 `telemetry-service` 里：`telemetry-ipc` 与
 * 各业务服务都要取它，而 `telemetry-service` 又依赖 Electron 的 `app`，
 * 直接互相 import 会形成循环。
 *
 * 这里只存引用，不做创建——创建在 `index.ts` 的启动流程里（那时才拿到 userData）。
 */

import type { TelemetryEventName, TelemetryEvents } from '@zznote/platform';

import type { TelemetryHandle } from './telemetry-service';

let current: TelemetryHandle | null = null;

/** 安装（启动时调用一次）。 */
export function installTelemetry(handle: TelemetryHandle): void {
  current = handle;
}

/** 取当前实例（未安装时为 null）。 */
export function telemetryHandle(): TelemetryHandle | null {
  return current;
}

/**
 * 打点（无实例时静默跳过）。
 *
 * 用便利函数而不是让每个调用点判空：埋点应该「无处不在」，
 * 而「遥测没装好」不该让业务流程写一堆 `?.`。
 */
export function track<N extends TelemetryEventName>(name: N, props: TelemetryEvents[N]): void {
  current?.track(name, props);
}

/** 报告错误（自动脱敏堆栈）。 */
export function trackError(input: { code: string; module: string; error: unknown }): void {
  current?.trackError(input);
}
