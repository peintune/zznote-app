/**
 * 扩展词计算（RET-02，SAG2 的「段落 → 扩展词」这一跳）。
 *
 * ## 与论文的关系（ADR 0009 差异 #7）
 *
 * 论文 Eq.2/3：
 * ```
 * φ_q(t,d) = (1 + log tf(t,d)) · I(t) · (1 + g_q(t,d))
 * w_r(d)   = 0.5 + 0.5 · s_r(d) / max(s_r)
 * ```
 * 其中 `g_q(t,d)` 是「词 t 与问题的连接项」（QUERY2DOC 式共现），`I(t)` 是 IDF。
 *
 * **本项目省略了 `g_q`**：它要求先算「词与问题的共现强度」，需要额外一次全库统计，
 * 对几百到几千篇的笔记库收益存疑。这是**有意的简化**，RET-03 要测它值不值。
 *
 * 保留下来的：词频（`1 + log tf`）、IDF、判定分数加权。这三项是论文的核心贡献，
 * 去掉它们扩展词就退化成「段落里出现最多的高频词」，会把「这个」「因此」全捞出来。
 */

/** 一个扩展词及权重。 */
export interface ExpansionTerm {
  term: string;
  /** 权重（越大越该被用来检索）。 */
  weight: number;
  /** 来源 seed（便于 trace 展示「这个词是从哪段扩展出来的」）。 */
  from: string;
}

/** 计算所需的上下文。 */
export interface ExpandOptions {
  /** 问题原文（问题里已有的词不能当扩展词，否则等于重复检索）。 */
  question: string;
  /** 全库段落总数（算 df 比例用）。 */
  totalChunks: number;
  /** 每个词的文档频率查询（返回在多少个块里出现）。 */
  documentFrequency: (term: string) => number;
  /** 分词函数（与建索引同一个，保证对齐）。 */
  segment: (text: string) => string[];
  /** 停用词集合。 */
  stopwords: ReadonlySet<string>;
  /** 取前多少个。 */
  limit: number;
}

/**
 * 从 seed 段落算出扩展词。
 *
 * `seeds` 要按判定分数从高到低传入——分数在这里直接参与加权，
 * 低分段落提取出来的词本身就是噪声。
 */
export function expandTerms(
  seeds: { id: string; text: string; score: number | null }[],
  options: ExpandOptions,
): ExpansionTerm[] {
  if (seeds.length === 0) return [];

  const questionTerms = new Set(options.segment(options.question));
  /**
   * 归一化基准。
   *
   * 论文 Eq.3 是 `0.5 + 0.5·s_r(d)/max(s_r)`，`max(s_r)` 指**本轮所有 seed 的最大分**。
   * 但只有一个 seed 时这个比值恒为 1，分数加权完全失效——低分 seed 与高分 seed
   * 贡献相同权重（单测抓到的）。
   *
   * 所以这里取 `max(所有 seed 分数, 1)`：多 seed 时与论文一致（比值 ≤ 1），
   * 单 seed 时退化成「用绝对分数」，低分 seed 的权重确实更低。
   */
  const maxScore = Math.max(...seeds.map((seed) => seed.score ?? 0), 1);
  const weights = new Map<string, { weight: number; from: string }>();

  for (const seed of seeds) {
    const tokens = options.segment(seed.text);
    const counts = new Map<string, number>();
    for (const token of tokens) {
      if (!isEligible(token, questionTerms, options.stopwords)) continue;
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }

    // 判定分数越高，它贡献的扩展词越可信（论文 Eq.3）。
    const seedWeight = 0.5 + 0.5 * ((seed.score ?? 0) / maxScore);

    for (const [term, tf] of counts) {
      const df = options.documentFrequency(term);
      if (df <= 0) continue;

      // 高频词过滤。手册 08 写的是「df > 10%·N 排除」，但**小库里这条会把所有词都排除**：
      // 2 个块的小库，「索引」df=2 → 100% > 10% → 一个扩展词都剩不下，多跳直接失效
      // （单测抓到的）。所以阈值改成「max(10%, 3/总块数)」：
      // - 大库（>30 块）：仍是 10%，与手册一致；
      // - 小库：至少允许出现在 3 个块里的词，否则无词可用。
      const ratio = df / Math.max(options.totalChunks, 1);
      const limit = Math.max(0.1, 3 / Math.max(options.totalChunks, 1));
      if (ratio > limit) continue;

      const idf = Math.log(1 + options.totalChunks / df);
      const weight = (1 + Math.log(tf)) * idf * seedWeight;
      const current = weights.get(term);
      if (!current || current.weight < weight) weights.set(term, { weight, from: seed.id });
    }
  }

  return [...weights.entries()]
    .map(([term, value]) => ({ term, weight: value.weight, from: value.from }))
    .sort((left, right) => right.weight - left.weight || left.term.localeCompare(right.term))
    .slice(0, options.limit);
}

/**
 * 词是否可作为扩展词。
 *
 * 过滤规则（每条都对应一种「没用的扩展词」）：
 * - 单字：中文单字太泛（「的」「了」被停用词挡了，但「事」「点」这类还剩）；
 * - 问题里已有的词：用它检索只会拿回已经看过的段落；
 * - 停用词；
 * - 纯数字与纯标点。
 */
function isEligible(
  term: string,
  questionTerms: Set<string>,
  stopwords: ReadonlySet<string>,
): boolean {
  if (term.length < 2) return false;
  if (questionTerms.has(term)) return false;
  if (stopwords.has(term)) return false;
  if (/^[\d\s\p{P}]+$/u.test(term)) return false;
  return true;
}
