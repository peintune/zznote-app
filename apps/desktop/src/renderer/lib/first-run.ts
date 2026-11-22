/**
 * 首次启动说明的显示规则（UI-10）。纯函数，可在 Node 里单测。
 *
 * 什么时候显示：**只在用户从没回答过的时候**。回答过（无论发送还是不发送）就不再出现，
 * 之后想改去「设置 → 隐私」。
 *
 * 不依赖 localStorage 记「看过了」：看过不等于回答过。关掉窗口、崩溃、刷新都不该让这件事
 * 默默消失，也不该替用户选「不发送」。事实来源只有一个：主进程那份偏好文件有没有被写过。
 */

export interface TelemetryStatusLike {
  enabled: boolean;
  /** 用户是否做过选择（主进程读偏好文件得出）。 */
  decided: boolean;
}

/**
 * 要不要显示首次启动说明。
 *
 * @param status 读不到状态时传 `null`：**不显示**。读不到说明主进程没准备好或出错了，
 *   这时弹一个会反复出现的说明比不弹更打扰，下次启动还会再判断。
 */
export function shouldAskTelemetry(status: TelemetryStatusLike | null): boolean {
  return status !== null && !status.decided;
}

/** 说明里「会发送什么」逐条列出的内容，由界面渲染。单独导出便于测试它与白名单一致。 */
export const TELEMETRY_SENT = [
  'telemetryFirstSentVersion',
  'telemetryFirstSentUsage',
  'telemetryFirstSentId',
] as const;

/** 「不会发送什么」。 */
export const TELEMETRY_NOT_SENT = [
  'telemetryFirstNotContent',
  'telemetryFirstNotPaths',
  'telemetryFirstNotQuery',
] as const;
