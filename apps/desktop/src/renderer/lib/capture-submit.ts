/**
 * 快速记录小窗的提交与键盘规则（ED-08）。抽成纯函数，不依赖 Vue，可在 Node 里单测。
 *
 * 键位约定：
 * - `Enter` 保存。
 * - `Shift+Enter` 换行（在输入里换行；保存时会被压成一行，见 `appendCapture`）。
 * - `Esc` 放弃并收起。
 * - **输入法组词期间的 `Enter` 是在确认候选词，不是保存。** 中文输入时最容易踩：
 *   拼音还没上屏就把半截拼音存进收集箱。`isComposing` 与 `keyCode === 229` 两个都要看：
 *   macOS 上 compositionend 先于最后一次 keydown 触发，此时 `isComposing` 已是 false，
 *   只有 `keyCode === 229` 还能识别（AskComposer 同一处理）。
 */

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}

export type CaptureKeyAction = 'submit' | 'cancel' | 'newline' | 'none';

export function captureKeyAction(event: KeyLike, composing = false): CaptureKeyAction {
  if (composing || event.isComposing || event.keyCode === 229) return 'none';
  if (event.key === 'Escape') return 'cancel';
  if (event.key === 'Enter') return event.shiftKey ? 'newline' : 'submit';
  return 'none';
}

/** 能不能提交：去掉首尾空白后非空。 */
export function canSubmitCapture(text: string): boolean {
  return text.trim() !== '';
}

/** 与契约 `capture.append` 的上限一致（超过会被主进程拒绝，界面提前拦住）。 */
export const CAPTURE_MAX_CHARS = 100_000;
