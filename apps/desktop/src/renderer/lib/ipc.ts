/**
 * renderer 侧的 IPC 调用封装（UI-01）。
 *
 * 所有 `window.zz.*` 都返回 `IpcResult<T>`（`{ ok, data }` 或 `{ ok, error }`）。
 * 组件里直接判 ok 会很啰嗦，这里统一转成「成功返回数据、失败抛 UiError」，
 * 让调用方用 try/catch 处理，同时保留原始错误码给界面展示。
 */

import type { ZzErrorPayload } from '@zznote/shared';

import { friendlyError } from './error-messages';

/** 带错误码的界面异常。 */
export class UiError extends Error {
  readonly code: string;

  constructor(payload: ZzErrorPayload) {
    super(payload.message);
    this.name = 'UiError';
    this.code = payload.code;
  }
}

type Envelope<T> = { ok: true; data: T } | { ok: false; error: ZzErrorPayload };

/** 解包 IPC 结果：失败时抛出 `UiError`。 */
export async function unwrap<T>(promise: Promise<Envelope<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new UiError(result.error);
  return result.data;
}

/**
 * 把任意异常转成**可展示的**文案。
 *
 * 对 `UiError` 走错误码映射：主进程的 message 是给日志看的
 * （`file changed on disk`），直接显示用户看不懂。没有映射的码原样露出，
 * 因为隐藏一个未知故障比显示技术消息更糟。
 */
export function errorText(error: unknown): string {
  if (error instanceof UiError) return friendlyError(error.code, error.message);
  if (error instanceof Error) return error.message;
  return String(error);
}
