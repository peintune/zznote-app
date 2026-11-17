/**
 * 编辑器内 AI 的操作状态机（AI-04）。
 *
 * 手册 04 的交互要求：
 * - 选中文字后可选润色/扩写/精简/纠错/翻译/续写/摘要/解释/自定义；
 * - 结果以**行内差异预览**显示，可以接受、拒绝、重新生成；
 * - **不要直接覆盖原文**；
 * - 所有操作都可以取消，失败时显示具体原因（额度不足、网络错误、模型错误）。
 *
 * ## 为什么要有状态机而不是散装布尔值
 *
 * 这个交互有 5 个状态（idle / running / preview / accepted / rejected），
 * 且有并发（用户可以连续点两次润色、可以在 running 时取消）。
 * 用散装布尔值会出现「已经接受了但旧的请求回来了又弹出预览」这类错乱。
 * 显式状态 + 请求序号可以彻底避免。
 */

import { diffText, type DiffResult } from './diff';

/** 操作状态。 */
export type EditorAiState =
  | { status: 'idle' }
  | { status: 'running'; requestId: number; preset: string; selection: string }
  | {
      status: 'preview';
      requestId: number;
      preset: string;
      selection: string;
      result: string;
      diff: DiffResult;
    }
  | { status: 'failed'; preset: string; reason: string };

/** 一次操作的结果。 */
export type EditorAiOutcome =
  { type: 'accepted'; text: string } | { type: 'rejected' } | { type: 'failed'; reason: string };

/** 操作选项。 */
export interface EditorAiOptions {
  /** 执行一次生成；接收 `signal` 以便取消。 */
  run: (input: { preset: string; selection: string; signal: AbortSignal }) => Promise<string>;
  /** 状态变化回调（界面据此渲染预览浮层）。 */
  onChange?: (state: EditorAiState) => void;
}

/**
 * 内联 AI 操作的控制器。
 *
 * 每次 `start()` 递增 `requestId`；回调里比对 `requestId`，
 * 过期的响应直接丢弃——这比在取消后 `try/catch` 更可靠
 * （取消与响应到达的时序无法保证）。
 */
export class EditorAi {
  private state: EditorAiState = { status: 'idle' };
  private requestId = 0;
  private controller: AbortController | null = null;

  constructor(private readonly options: EditorAiOptions) {}

  /** 当前状态。 */
  current(): EditorAiState {
    return this.state;
  }

  /**
   * 开始一次操作。
   *
   * `selection` 必须非空——没有选中文字时这些预设没有意义，
   * 界面应该禁用按钮，这里做最后一道校验。
   */
  async start(preset: string, selection: string): Promise<void> {
    if (selection.trim() === '') {
      this.update({ status: 'failed', preset, reason: '请先选中要处理的文字。' });
      return;
    }

    // 取消上一次（用户可能连续点了两个不同的操作）。
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;

    this.requestId += 1;
    const requestId = this.requestId;

    this.update({ status: 'running', requestId, preset, selection });

    try {
      const result = await this.options.run({ preset, selection, signal: controller.signal });
      // 过期响应：丢弃（用户已经取消或发了新请求）。
      if (requestId !== this.requestId || controller.signal.aborted) return;

      const diff = diffText(selection, result);
      if (!diff.changed) {
        // 模型返回了与原文相同的内容：不该弹一个「没有变化」的预览，
        // 那会让用户以为功能坏了。
        this.update({ status: 'failed', preset, reason: '模型没有给出改动。' });
        return;
      }

      this.update({ status: 'preview', requestId, preset, selection, result, diff });
    } catch (error) {
      if (requestId !== this.requestId || controller.signal.aborted) return;
      this.update({ status: 'failed', preset, reason: describeEditorError(error) });
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }

  /** 取消当前操作（回到 idle）。 */
  cancel(): void {
    this.requestId += 1;
    this.controller?.abort();
    this.controller = null;
    this.update({ status: 'idle' });
  }

  /** 接受预览结果。返回要写进编辑器的文本。 */
  accept(): EditorAiOutcome {
    if (this.state.status !== 'preview') return { type: 'rejected' };
    const text = this.state.result;
    this.update({ status: 'idle' });
    return { type: 'accepted', text };
  }

  /** 拒绝预览结果。 */
  reject(): EditorAiOutcome {
    if (this.state.status !== 'preview') return { type: 'rejected' };
    this.update({ status: 'idle' });
    return { type: 'rejected' };
  }

  /** 重新生成（同一预设、同一段选中文字）。 */
  async regenerate(): Promise<void> {
    const state = this.state;
    const preset = state.status === 'preview' || state.status === 'failed' ? state.preset : '';
    const selection = state.status === 'preview' ? state.selection : '';
    if (preset === '' || selection === '') return;
    await this.start(preset, selection);
  }

  private update(state: EditorAiState): void {
    this.state = state;
    this.options.onChange?.(state);
  }
}

/**
 * 错误转成用户可读的话。
 *
 * 手册要求「失败时显示具体原因（额度不足、网络错误、模型错误）」——
 * 所以这里要**区分**，不能统一说「AI 调用失败」。
 */
export function describeEditorError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  if (/额度|余额|quota|insufficient/i.test(message)) return 'AI 额度不足，请充值或配置自备 Key。';
  if (/网络|连接|network|fetch|timeout|超时/i.test(message)) return '网络异常，请检查连接后重试。';
  if (/上下文|context|too long|超过/i.test(message)) return '选中的内容太长，请缩短后再试。';
  if (/密钥|key|401|403|拒绝访问/i.test(message)) return 'API 密钥无效或权限不足，请检查 AI 设置。';
  if (/模型|model|404|不支持/i.test(message)) return '模型不存在或当前服务不支持，请核对模型名称。';
  if (/取消|abort/i.test(message)) return '操作已取消。';

  // 兜底：保留原始信息（不含路径，`provider` 已经做过脱敏）。
  return message === '' ? 'AI 调用失败，请稍后重试。' : message;
}
