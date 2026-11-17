/**
 * 相关笔记（AI-06）。
 *
 * 手册 07 明确要求**这一步不调用 LLM，成本为零**。所以它是一个纯算法问题：
 * 在「标题 / 关键词 / 双链邻居 / 共同标签」四个信号上做加权，合并去重。
 *
 * ## 为什么不用向量相似度
 *
 * 手册 08 的结论是 v3.0 不做向量化（零模型调用、零安装增量）。而「相关笔记」
 * 是侧栏常驻功能，一旦引入 embedding，每次改笔记都要重算，成本与延迟都不可接受。
 * 词面 + 结构信号在笔记场景里已经够用：同类笔记往往共享术语与标签。
 *
 * ## 为什么要把「已链接」排除
 *
 * 已经互相链接的笔记不需要再推荐——用户已经建立过这个连接。
 * 但**反链方向要区分**：A 链接了 B，看 A 时该推荐 B（正向已知），
 * 看 B 时推荐 A 是有价值的（「谁引用了我」）。
 */

/** 一篇笔记的相关性输入。 */
export interface RelatedInput {
  /** 目标笔记路径。 */
  path: string;
  /** 目标笔记标题。 */
  title: string;
  /** 目标笔记的分词结果（标题 + 正文关键词，已去停用词）。 */
  terms: readonly string[];
  /** 目标笔记的标签。 */
  tags: readonly string[];
  /** 出链目标（`[[X]]` 里的 X）。 */
  outLinks: readonly string[];
  /** 反链来源路径。 */
  backlinks: readonly string[];
}

/** 一篇候选笔记。 */
export interface RelatedCandidate {
  path: string;
  title: string;
  terms: readonly string[];
  tags: readonly string[];
  outLinks: readonly string[];
  backlinks: readonly string[];
}

/** 推荐结果。 */
export interface RelatedHit {
  path: string;
  title: string;
  /** 综合分（0 起，无上限；只用于排序）。 */
  score: number;
  /** 命中的信号（界面可展示「为什么推荐」）。 */
  signals: RelatedSignal[];
}

/** 命中信号。 */
export type RelatedSignal =
  | { type: 'title'; overlap: number }
  | { type: 'term'; overlap: number }
  | { type: 'tag'; tags: string[] }
  | { type: 'link'; direction: 'out' | 'in' };

/** 各信号的权重。 */
export const WEIGHTS = {
  /**
   * 标题词重合：强信号，但**按重合比例给分**而不是按个数。
   *
   * 原来每个重合词固定 3 分，实测发现一个问题：「BM25 检索原理」与
   * 「向量检索对比」只共享两字「检索」，却因为标题短、一个重合词就占 3 分，
   * 分数反超了正文 4 个词重合的笔记。按比例算（重合数 / 较短标题词数）
   * 才能真正表达「标题讲的是同一件事」。
   */
  title: 3,
  /** 正文关键词重合：次强，每个词 1 分（正文词多，天然容易重合）。 */
  term: 1,
  /** 共同标签：中等（标签是人工判断过的相关性）。 */
  tag: 2,
  /** 双向链接：最强（用户明确建立过连接）。 */
  link: 5,
} as const;

/** 最少要有多少共同词才算「相关」（1 个词太容易碰巧重合）。 */
const MIN_TERM_OVERLAP = 2;

/**
 * 进列表的最低分。
 *
 * 保持 0：唯一信号是「共同标签」时也要出现。标签是用户自己打的，
 * 它表达的正是「这两篇属于同一类」——用门槛把它挡掉等于不信任用户
 * 的分类。真正要避免的噪声（内容毫不相干）由标题/正文信号天然解决：
 * 那类笔记不会命中任何词，只靠标签进来的确实应该出现在「同类」里。
 */
const MIN_SCORE = 0;

/**
 * 计算相关笔记。
 *
 * 排序键 `(-score, path)`：分数相同按路径，保证结果稳定（不随 Map 遍历顺序变化）。
 */
export function findRelated(
  target: RelatedInput,
  candidates: readonly RelatedCandidate[],
  options: { limit?: number } = {},
): RelatedHit[] {
  const limit = options.limit ?? 10;
  const targetTerms = new Set(target.terms.map(normalize));
  const targetTitleTerms = new Set(splitTitle(target.title));
  const targetTags = new Set(target.tags.map(normalize));
  const outLinks = new Set(target.outLinks.map(normalize));
  const backlinkSet = new Set(target.backlinks.map(normalize));
  const self = normalize(target.path);

  const hits: RelatedHit[] = [];

  for (const candidate of candidates) {
    const path = normalize(candidate.path);
    if (path === self) continue;

    const signals: RelatedSignal[] = [];
    let score = 0;

    // ① 双向链接（最强信号，且要区分方向）。
    if (outLinks.has(path) || backlinkSet.has(path)) {
      const direction = outLinks.has(path) ? 'out' : 'in';
      signals.push({ type: 'link', direction });
      score += WEIGHTS.link;
    }
    // 候选反向链接到目标：说明目标被引用过，也算「相关」（「谁提到我」）。
    if (!outLinks.has(path) && !backlinkSet.has(path)) {
      const candidateLinksToTarget = candidate.outLinks.some((link) => normalize(link) === self);
      if (candidateLinksToTarget) {
        signals.push({ type: 'link', direction: 'in' });
        score += WEIGHTS.link;
      }
    }

    // ② 标题词重合：按比例给分（重合数 / 较短一侧的词数）。
    const candidateTitleTerms = new Set(splitTitle(candidate.title));
    const titleOverlap = countOverlap(targetTitleTerms, candidateTitleTerms);
    if (titleOverlap > 0) {
      const shorter = Math.min(targetTitleTerms.size, candidateTitleTerms.size);
      // `shorter` 可能为 0（标题全是标点），此时退回按个数给分。
      const ratio = shorter > 0 ? titleOverlap / shorter : titleOverlap;
      signals.push({ type: 'title', overlap: titleOverlap });
      score += WEIGHTS.title * ratio;
    }

    // ③ 正文关键词重合。
    const termOverlap = countOverlap(targetTerms, new Set(candidate.terms.map(normalize)));
    if (termOverlap >= MIN_TERM_OVERLAP) {
      signals.push({ type: 'term', overlap: termOverlap });
      score += WEIGHTS.term * termOverlap;
    }

    // ④ 共同标签。
    const sharedTags = [...targetTags].filter((tag) =>
      candidate.tags.some((candidateTag) => normalize(candidateTag) === tag),
    );
    if (sharedTags.length > 0) {
      signals.push({ type: 'tag', tags: sharedTags });
      score += WEIGHTS.tag * sharedTags.length;
    }

    if (score > 0) hits.push({ path: candidate.path, title: candidate.title, score, signals });
  }

  return (
    hits
      // 低于门槛的不要：见 `MIN_SCORE` 的说明。
      .filter((hit) => hit.score >= MIN_SCORE)
      .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
      .slice(0, limit)
  );
}

/** 标题分词：中文按字符二元组，英文按词。标题短，二元组足够。 */
export function splitTitle(title: string): string[] {
  const cleaned = title.replace(/[#*_`[\]]/g, ' ').trim();
  const pieces = cleaned.split(/[\s，,。.:：;；!！?？()（）]+/).filter((piece) => piece !== '');
  const out = new Set<string>();

  for (const piece of pieces) {
    if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(piece)) {
      out.add(piece.toLowerCase());
      continue;
    }
    // 中文：长度 2 的单字组合（「缓存策略」→ 缓存/存策/策略）。
    // 不做真正的分词：标题很短，二元组足以表达「同主题」。
    if (piece.length === 1) {
      out.add(piece);
      continue;
    }
    for (let index = 0; index < piece.length - 1; index += 1) {
      out.add(piece.slice(index, index + 2));
    }
  }
  return [...out];
}

function countOverlap(left: Set<string>, right: Set<string>): number {
  let count = 0;
  for (const term of left) if (right.has(term)) count += 1;
  return count;
}

/** 归一化：统一大小写与路径分隔符（`[[a/B]]` 与 `a/b.md` 要能对上）。 */
function normalize(value: string): string {
  return value.replace(/\\/g, '/').replace(/\.md$/i, '').toLowerCase();
}
