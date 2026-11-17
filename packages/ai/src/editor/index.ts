/**
 * 编辑器内 AI（AI-04）。
 *
 * - `diff.ts`：行内差异（词级对齐 + 前后缀裁剪）
 * - `completion.ts`：Tab 补全的上下文裁剪与结果校验
 * - `controller.ts`：内联操作的 5 状态机（预览/接受/拒绝/重生成/取消）
 *
 * 界面接线（BubbleMenu、ghost text 的 Decoration、命令菜单）在 renderer，
 * 本模块只提供纯逻辑。
 */

export { diffText } from './diff';
export type { DiffResult, DiffSegment } from './diff';
export {
  AFTER_LIMIT,
  BEFORE_LIMIT,
  cleanCompletion,
  clipContext,
  validateCompletion,
} from './completion';
export type { CompletionContext } from './completion';
export { EditorAi, describeEditorError } from './controller';
export type { EditorAiOptions, EditorAiOutcome, EditorAiState } from './controller';
