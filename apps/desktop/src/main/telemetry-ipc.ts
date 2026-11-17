/**
 * 遥测的 IPC 处理器（PLT-05）。
 *
 * 三个通道都是「读状态 / 开关 / 立刻上报」。**没有写事件的通道**：
 * 埋点全在主进程，renderer 无法伪造事件——这是「不记录正文」承诺的前提。
 */

import { handleIpc } from './ipc';
import { telemetryHandle } from './telemetry-state';

/**
 * 开关的持久化回调（由 `index.ts` 注入）。
 *
 * 不直接 import `index.ts`：那是启动入口，会形成循环依赖，
 * 也会让这个模块在测试里必须连带拉起整个 Electron。
 */
let persist: ((enabled: boolean) => void) | null = null;

/** 注入持久化实现（启动时调用一次）。 */
export function setTelemetryPersistence(fn: (enabled: boolean) => void): void {
  persist = fn;
}

/** 遥测处理器。 */
export const telemetryHandlers = {
  'telemetry.status': (raw: unknown) =>
    handleIpc('telemetry.status', raw, () => {
      const status = telemetryHandle()?.status() ?? { enabled: false, queued: 0 };
      return { enabled: status.enabled, queued: status.queued };
    }),

  'telemetry.setEnabled': (raw: unknown) =>
    handleIpc('telemetry.setEnabled', raw, (input) => {
      const handle = telemetryHandle();
      handle?.setEnabled(input.enabled);
      // 落盘：用户开启后重启又变回关闭，会让人觉得「开关没用」。
      persist?.(input.enabled);
      const status = handle?.status() ?? { enabled: false, queued: 0 };
      return { enabled: status.enabled, queued: status.queued };
    }),

  'telemetry.flush': (raw: unknown) =>
    handleIpc('telemetry.flush', raw, async () => {
      const handle = telemetryHandle();
      await handle?.telemetry.flush();
      return { queued: handle?.status().queued ?? 0 };
    }),
};
