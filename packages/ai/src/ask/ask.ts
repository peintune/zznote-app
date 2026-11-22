/**
 * 「问笔记」的问答管线（AI-05）。
 *
 * 串起三件事：**深度检索（RET-02）→ 渲染证据 → `qa_answer` 生成 → 解析引用**。
 *
 * ## 三个必须做对的地方
 *
 * 1. **证据不足时给固定措辞**，不是「抱歉我不知道」。界面靠 `NO_EVIDENCE` 常量
 *    识别空态并显示「用通用知识回答」的按钮，靠语气判断不可靠。
 * 2. **引用编号必须与证据一一对应**。证据编号从 1 开始、按检索评分排序；
 *    渲染时把编号写进证据文本（`[1] (路径) 内容`），模型才会照着编号引用。
 * 3. **降级要说清楚**。检索降级（判定失败）或直接跳过 deep 时，`degraded` 为真，
 *    界面要提示「本次为快速检索，可能不完整」——用户有权知道答案基于什么检索。
 */

import { NO_EVIDENCE, PromptRegistry } from '../prompt';
import type { ChatMessage } from '../types';

import type { CitationSource } from './citations';
import { prepareAskHistory, type AskHistoryTurn } from './history';

/*
 * 本包按依赖方向规则只依赖 `shared`，所以不能 import `@zznote/retrieval`。
 * 这里用结构类型描述「检索结果长什么样」——结构类型的好处正是：
 * 只要 `DeepRetriever` 的返回值形状对得上，不需要显式依赖它。
 */

/** 一段证据（与 `@zznote/retrieval` 的 `Evidence` 结构兼容）。 */
export interface AskEvidence {
  path: string;
  title: string;
  text: string;
  /** 判定分；未判定为 null。 */
  score: number | null;
}

/** 检索轨迹（只要求这几个字段，`Trace` 有更多也能传）。 */
export interface AskTrace {
  degraded: boolean;
  hops: { hop: number; terms: string[]; candidates: number; added: number }[];
}

/** 检索结果。 */
export interface AskRetrieval {
  evidence: AskEvidence[];
  trace: AskTrace;
}

/** 检索器契约（`DeepRetriever` 与 `QuickRetriever` 都满足）。 */
export interface AskRetriever {
  retrieve(question: string): Promise<AskRetrieval>;
}

/** 问答的依赖。 */
export interface AskDeps {
  /** 检索器（deep 优先；没有 AI 时可以用 quick 包装）。 */
  retriever: AskRetriever;
  /** 生成回答（注入便于测试）。 */
  generate: (messages: ChatMessage[]) => Promise<string>;
  registry?: PromptRegistry;
  /** 按时间顺序排列的已完成问答，用于理解本轮问题。 */
  history?: readonly AskHistoryTurn[];
  /** 独立问题，用于检索；生成仍使用用户的原问题。 */
  retrievalQuestion?: string;
  /** 最多把几条证据送给模型（默认 8，手册 08 的 `finalTop`）。 */
  maxEvidence?: number;
  /** 每条证据截断字符数。 */
  evidenceChars?: number;
}

/** 一次问答的结果。 */
export interface AskResult {
  /** 回答原文（含 `[n]` 标记）。 */
  answer: string;
  /** 是否有证据不足的空态标记。 */
  noEvidence: boolean;
  /** 证据（引用编号与它对应）。 */
  sources: CitationSource[];
  /** 检索过程（界面可展开看「每一跳查了什么」）。 */
  trace: AskTrace;
  /** 是否走了降级路径（判定失败或跳过 deep）。 */
  degraded: boolean;
}

/** 检索本轮证据并生成回答，历史仅用于理解对话上下文。 */
export async function askNotes(question: string, deps: AskDeps): Promise<AskResult> {
  const registry = deps.registry ?? new PromptRegistry();
  const maxEvidence = deps.maxEvidence ?? 8;
  const evidenceChars = deps.evidenceChars ?? 600;

  const trimmed = question.trim();
  if (trimmed === '') {
    return {
      answer: NO_EVIDENCE,
      noEvidence: true,
      sources: [],
      trace: emptyTrace(),
      degraded: false,
    };
  }

  // ── 1. 检索 ──
  const { evidence, trace } = await deps.retriever.retrieve(
    deps.retrievalQuestion?.trim() || trimmed,
  );
  const picked = evidence.slice(0, maxEvidence);

  // ── 2. 没有证据：不走生成 ──
  //
  // 关键：不要让模型「自由发挥」。没检索到就明确说没有，
  // 这是手册「不要编造」最直接的落实方式。
  if (picked.length === 0) {
    return {
      answer: NO_EVIDENCE,
      noEvidence: true,
      sources: [],
      trace,
      degraded: trace.degraded,
    };
  }

  // ── 3. 渲染证据 + 生成 ──
  const sources = picked.map((item, index) => toSource(item, index + 1));
  const messages = registry.buildMessages('qa_answer', {
    evidence: renderEvidence(picked, sources, evidenceChars),
    question: trimmed,
  });
  if (deps.history) messages.splice(-1, 0, ...prepareAskHistory(deps.history));

  const answer = (await deps.generate(messages)).trim();
  const noEvidence = answer === '' || answer.includes(NO_EVIDENCE);

  return {
    answer: noEvidence ? NO_EVIDENCE : answer,
    noEvidence,
    sources: noEvidence ? [] : sources,
    trace,
    degraded: trace.degraded,
  };
}

/**
 * 把证据渲染成 Prompt 里的一段文本。
 *
 * 格式 `[n] (路径) 内容`：编号在最前，模型最容易照抄；
 * 带上路径能减少「把 A 的内容归到 B」这类跨段混淆。
 */
export function renderEvidence(
  evidence: readonly AskEvidence[],
  sources: readonly CitationSource[],
  chars: number,
): string {
  return evidence
    .map((item, index) => {
      const source = sources[index];
      const label = source ? `[${source.index}]` : `[${index + 1}]`;
      return `${label} (${item.path}) ${clip(item.text, chars)}`;
    })
    .join('\n\n');
}

/** 证据转引用源。 */
function toSource(item: AskEvidence, index: number): CitationSource {
  return {
    index,
    path: item.path,
    title: item.title,
    // 行号来自检索阶段的命中位置；拿不到时用 0 表示「跳到文件开头」。
    line: 0,
    snippet: clip(item.text, 120),
  };
}

/** 空 trace（空问题时用）。 */
function emptyTrace(): AskTrace {
  return { degraded: false, hops: [] };
}

/** 按字符截断（不切坏 emoji）。 */
function clip(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(single);
  return chars.length <= max ? single : `${chars.slice(0, max).join('')}…`;
}
