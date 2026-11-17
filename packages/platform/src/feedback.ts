/**
 * 反馈提交（REL-04 / Beta 期基础设施）。
 *
 * ## 为什么 Beta 期必须有它
 *
 * 内测的核心是「用户能告诉你哪里不对」。没有反馈入口时，用户只能去官网找邮箱，
 * 而多数人不会——于是 Beta 变成「自己猜哪里有问题」。
 *
 * ## 与服务端契约（runjam_web 的 ingest.mjs）
 *
 * `POST /platform/zznote/feedback`，必填 `installation_id`（安装 UUID），
 * `request_id`（幂等键，服务端用它去重——重试不会产生两条反馈），
 * `type`（`bug`/`feature`/`praise`/`other`）、`content`（≤10000 字），
 * 可选 `email`、`screenshot_url`（必须 https）。
 *
 * ## 决策
 *
 * 1. **不需要登录**：反馈不该要求用户先注册。服务端也允许匿名（用 installation_id 归因）。
 * 2. **request_id 用户侧生成并保留**：提交失败时用户可以重试，服务端按 request_id 去重。
 *    若每次重试都换 id，用户点三次就会有三条一样的反馈。
 * 3. **不自动附带日志内容**：Beta 期最想知道的恰好是「用户配置了什么」，
 *    但那属于隐私范畴。只在用户主动勾选时附上版本与系统信息（不含笔记内容）。
 */

import { randomUUID } from 'node:crypto';

/** 反馈类型（与服务端的枚举一致）。 */
export type FeedbackType = 'bug' | 'feature' | 'praise' | 'other';

/** 提交结果。 */
export interface FeedbackResult {
  ok: boolean;
  /** 服务端返回的记录 id（成功时）。 */
  id: string;
  /** 失败原因（用户可读）。 */
  error: string;
}

/** 环境信息（用户勾选「附带系统信息」时提交）。 */
export interface DiagnosticInfo {
  appVersion: string;
  platform: string;
  arch: string;
  osVersion: string;
}

/** 格式化诊断信息（不含任何笔记内容）。 */
export function formatDiagnostics(info: DiagnosticInfo): string {
  return [
    '',
    '---',
    `应用版本：${info.appVersion}`,
    `系统：${info.platform} ${info.arch}`,
    `系统版本：${info.osVersion}`,
  ].join('\n');
}

/** 校验反馈内容。返回错误信息或空串。 */
export function validateFeedback(input: { type: string; content: string; email?: string }): string {
  const content = input.content.trim();
  if (content === '') return '请填写反馈内容。';
  if (content.length > 10_000) return '反馈内容不能超过 10,000 字。';
  if (!['bug', 'feature', 'praise', 'other'].includes(input.type)) return '反馈类型无效。';
  if (
    input.email !== undefined &&
    input.email !== '' &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)
  ) {
    return '请填写有效的邮箱地址，或留空。';
  }
  return '';
}

/**
 * 生成幂等键。
 *
 * 同一次「填写-提交」过程用同一个 id（用户重试时复用），
 * 所以这个函数在**开始填写**时调用一次，而不是每次提交时调用。
 */
export function newRequestId(): string {
  return randomUUID();
}
