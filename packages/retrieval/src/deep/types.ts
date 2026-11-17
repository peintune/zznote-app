/**
 * 深度检索的类型与预算（RET-02，SAG2 式）。
 *
 * 三层来源严格分开标注（ADR 0009 的要求）：论文原做法 / 本项目自研扩展。
 * 每一项自研都标了「可消融」——RET-03 的评测要能逐项开关，否则无法判断某个
 * 自研设计究竟有没有用。
 */

/** 一段候选证据。 */
export interface Evidence {
  /** 在本次检索内稳定（用于 trace 与引用编号）。 */
  id: string;
  path: string;
  title: string;
  chunkId: number;
  headingPath: string;
  /** 原文（已截断）。 */
  text: string;
  /** BM25 原始分。 */
  bm25: number;
  /** 判定模型给的相关性分（0–1）；第一跳之前为 null。 */
  score: number | null;
  /** 判定模型给的角色。 */
  role: 'answer' | 'bridge' | 'irrelevant' | null;
  /** 在第几跳被检索到（0 表示问题直接检索）。 */
  hop: number;
  /** 首次进入候选时的排名（用于平局打破）。 */
  firstRank: number;
}

/** 一跳的执行记录（供界面展示「检索过程」与评测分析）。 */
export interface TraceHop {
  hop: number;
  /** 本轮使用的扩展词（第 0 跳为空）。 */
  terms: string[];
  /** 图谱扩展带来的邻居笔记（自研项）。 */
  graphNeighbors: string[];
  /** 本轮候选数。 */
  candidates: number;
  /** 本轮判定调用次数。 */
  judgeCalls: number;
  /** 本轮判定给的 missing 提示。 */
  missing: string;
  /** 本轮是否有新证据入选。 */
  added: number;
}

/** 一次深度检索的完整审计记录。 */
export interface Trace {
  question: string;
  hops: TraceHop[];
  /** 是否因判定模型认为证据充分而提前停止。 */
  sufficient: boolean;
  /** 是否走了降级路径（无 AI / 判定失败）。 */
  degraded: boolean;
  /** 总判定调用次数。 */
  judgeCalls: number;
  /** 估算或真实的输入 token 数。 */
  inputTokens: number;
  /** 总耗时（毫秒）。 */
  ms: number;
}

/** 判定函数：给定候选，返回分数与角色。 */
export type JudgeFn = (input: JudgeInput) => Promise<JudgeOutput>;

/** 判定的输入。 */
export interface JudgeInput {
  question: string;
  /** 已选证据（共享上下文）。 */
  context: Evidence[];
  /** 待判定候选。 */
  candidates: Evidence[];
  /** 上一次判定的 missing 提示（作为额外线索）。 */
  missing: string;
  signal?: AbortSignal;
}

/** 判定的输出。 */
export interface JudgeOutput {
  items: { id: string; score: number; role: Evidence['role'] }[];
  sufficient: boolean;
  missing: string;
  /** 本次调用的输入 token（可选，用于成本统计）。 */
  inputTokens?: number;
}

/**
 * 预算。
 *
 * **全部是本地参数，不是论文参数**（ADR 0009 差异 #8）：论文用 `B=100, K=10, L=20,
 * F=5, H=2` 且最多 340 次段落判定，那是面向通用语料调的；本项目的笔记库通常几百到
 * 几千篇，按本地规模缩减到下面的值。评测时再调。
 */
export interface Budget {
  /** 扩展轮数上限。论文 H=2，本项目保持一致。 */
  maxHops: number;
  /** 判定调用次数上限（按「调用次数」而不是「段落数」，因为本项目是 listwise）。 */
  maxJudge: number;
  /** 每轮送入判定的候选数。 */
  maxCandidatesPerHop: number;
  /** 第 0 跳直接检索的候选数。 */
  hop0Candidates: number;
  /** 每跳从判定结果里取 top N 加入 context。 */
  contextTop: number;
  /** 每跳的扩展词数量。 */
  expandTerms: number;
  /** 每跳用几个 seed 段落产生扩展词。 */
  seedTop: number;
  /** 终排返回的段数。 */
  finalTop: number;
  /** 送判定时单段截断字符数（控制 token）。 */
  candidateChars: number;
  /** 入选 context 的最低分（低于它视为不相关）。 */
  threshold: number;
}

/** 默认预算（按本地笔记库规模调，见上文注释）。 */
export const DEFAULT_BUDGET: Budget = {
  maxHops: 2,
  // listwise 一次判 12 个，3 次调用约覆盖 36 段；留一点余量。
  maxJudge: 4,
  maxCandidatesPerHop: 12,
  hop0Candidates: 24,
  contextTop: 4,
  expandTerms: 8,
  seedTop: 3,
  finalTop: 8,
  candidateChars: 600,
  threshold: 0.3,
};

/** 可消融开关（对应 ADR 0009 里的「自研项」）。 */
export interface Ablations {
  /**
   * 最终轮重打分。
   *
   * 论文明确「Earlier candidates are rescored because each was judged before the later
   * hops were retrieved」（ADR 0009 决定 5 建议补进设计）。不重打分的话，第一跳的桥接段
   * 是在「没有后续证据」的上下文里被判的，可能被永久判死。
   */
  finalRescore: boolean;
  /** 用 `missing` 作为下一跳的额外查询词（本项目自研，论文无）。 */
  useMissing: boolean;
  /** 图谱扩展（[[出链]] + 反链 + 同标签，笔记特有，论文无）。 */
  graphExpansion: boolean;
  /** listwise 判定（论文是单候选，本项目为省成本改批量）。 */
  listwise: boolean;
}

/** 默认全开（评测时逐个关闭做消融）。 */
export const DEFAULT_ABLATIONS: Ablations = {
  finalRescore: true,
  useMissing: true,
  graphExpansion: true,
  listwise: true,
};
