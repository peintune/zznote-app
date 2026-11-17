/**
 * 「问笔记」走哪一档（AI-08）。
 *
 * 从主进程的 `ask-service.ts` 抽出来：这是一个**产品决策**而不是实现细节，
 * 值得单测覆盖——判错了会让用户在没配 Key 时看到「AI 回答」的字样，
 * 或者在配了 Key 时莫名其妙只拿到检索结果。
 */

/** 两档模式。 */
export type AskMode = 'search' | 'answer';

export interface ModeInput {
  /** 用户是否显式要求「只看检索结果」。 */
  forceSearch: boolean;
  /** 是否配了可用的 AI provider。 */
  hasProvider: boolean;
}

/**
 * 决定模式。
 *
 * 三个条件里 `hasProvider` 是硬门槛：没配服务就一定走 `search`，
 * 因为 `answer` 档需要调用模型（判定 + 生成），不可能在没 Key 时成立。
 *
 * `forceSearch` 是用户的显式选择，优先级最高——他可能就想自己读原文。
 */
export function decideMode(input: ModeInput): AskMode {
  if (input.forceSearch) return 'search';
  if (!input.hasProvider) return 'search';
  return 'answer';
}

/**
 * 面板标题该写什么。
 *
 * 判断依据是**有没有配 AI**，不是「这一次走的哪一档」。
 * 原因：配置状态是持久的，而档位只对当前这一次提问有效。配了 AI 但用户
 * 勾了「只看检索」，标题仍是「问笔记」——结果的说明文字会讲清这一次
 * 只给了原文片段（见 `askEmptyHintFor` 与界面的 `.mode-hint`）。
 *
 * 反过来，没配 AI 时标题写「问笔记」就是空头承诺，所以必须区分。
 */
export function askTitleFor(configured: boolean): string {
  return configured ? '问笔记' : '在笔记里查找';
}

/**
 * 空态提示。
 *
 * `search` 档必须**明说**「不是 AI 回答，是原文片段」——
 * 用户有权知道眼前的文字从哪来。
 */
export function askEmptyHintFor(mode: AskMode): string {
  return mode === 'answer'
    ? '按 Enter 提问。回答会标注出处，点编号可跳到对应笔记。'
    : '按 Enter 检索。会列出包含相关内容的段落，点标题可跳到那篇笔记。';
}
