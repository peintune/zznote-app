/**
 * 跳之间的「检索侧」操作（RET-02）：算扩展词、用扩展词 + 图谱邻居收集候选。
 *
 * 从 `deep.ts` 抽出来：那边是**控制流**（该不该跳、跳几次、如何终排），
 * 这里是**怎么把下一批候选找出来**。两者混在一起会超行数上限，
 * 而且「换扩展策略」「换图谱扩展方式」时只应改这一个文件。
 */

import type { SearchScope, VaultIndexer } from '@zznote/index';

import { toEvidence } from './evidence';
import type { Ablations, Budget, Evidence } from './types';
import { expandTerms, type ExpansionTerm } from './expand';

/** 分词器契约（与建索引同一个实现）。 */
export interface Segmenter {
  segment: (text: string) => string[];
  stopwords: ReadonlySet<string>;
}

/** 共享的可变状态。 */
export interface GatherContext {
  indexer: VaultIndexer;
  pending: Map<string, Evidence>;
  /** 检索范围（AI-12）：扩展词检索与图谱邻居都必须过它。 */
  scope?: SearchScope | undefined;
}

/**
 * 算扩展词。
 *
 * `df` 走索引的 `term_df` 表（真实值）。用固定值或估算会让 IDF 失真——
 * 那正是「扩展词退化成高频词」的原因。
 */
async function computeTerms(
  indexer: VaultIndexer,
  segmenter: Segmenter,
  question: string,
  seeds: Evidence[],
  budget: Budget,
): Promise<ExpansionTerm[]> {
  const status = await indexer.status();
  // df 查询是同步函数签名，这里先把 seed 会用到的词全部取出来缓存。
  const cache = new Map<string, number>();
  const documentFrequency = (term: string): number => cache.get(term) ?? 0;

  // 两遍：先分词收集候选词，再批量查 df 填缓存。
  const probe = expandTerms(
    seeds.map((seed) => ({ id: seed.id, text: seed.text, score: seed.score })),
    {
      question,
      totalChunks: status.chunks,
      documentFrequency: () => 1,
      segment: segmenter.segment,
      stopwords: segmenter.stopwords,
      limit: Number.MAX_SAFE_INTEGER,
    },
  );
  await Promise.all(
    probe.map(async (item) => {
      cache.set(item.term, await indexer.documentFrequency(item.term));
    }),
  );

  return expandTerms(
    seeds.map((seed) => ({ id: seed.id, text: seed.text, score: seed.score })),
    {
      question,
      totalChunks: status.chunks,
      documentFrequency,
      segment: segmenter.segment,
      stopwords: segmenter.stopwords,
      limit: budget.expandTerms,
    },
  );
}

/** 用扩展词检索并补充图谱邻居，返回去重后的候选。 */
async function gather(
  context: GatherContext,
  question: string,
  terms: ExpansionTerm[],
  seeds: Evidence[],
  budget: Budget,
  ablations: Ablations,
  seen: Map<number, Evidence>,
): Promise<{ candidates: Evidence[]; neighbors: string[] }> {
  const { indexer, pending, scope } = context;
  const collected: Evidence[] = [];
  const neighbors: string[] = [];
  const perTerm = Math.max(2, Math.ceil(budget.maxCandidatesPerHop / Math.max(terms.length, 1)));

  // 轮流取：每个扩展词都拿一点，避免第一个词的命中把名额占满。
  for (const term of terms) {
    const hits = await indexer.search(term.term, perTerm, scope);
    for (const hit of hits) {
      if (seen.has(hit.chunkId)) continue;
      const evidence = toEvidence(hit, 1, collected.length);
      seen.set(hit.chunkId, evidence);
      collected.push(evidence);
      pending.set(evidence.id, evidence);
      if (collected.length >= budget.maxCandidatesPerHop) break;
    }
    if (collected.length >= budget.maxCandidatesPerHop) break;
  }

  // 图谱扩展（本项目自研，论文无）：seed 所在笔记的出链与反链。
  if (ablations.graphExpansion) {
    for (const seed of seeds.slice(0, 2)) {
      const links = await indexer.backlinks(seed.path).catch(() => null);
      for (const linked of links?.linked ?? []) {
        if (neighbors.includes(linked.path)) continue;
        neighbors.push(linked.path);
        if (collected.length >= budget.maxCandidatesPerHop) break;
        const hits = await indexer.search(linked.title, 2, scope);
        for (const hit of hits) {
          if (seen.has(hit.chunkId)) continue;
          const evidence = toEvidence(hit, 1, collected.length);
          seen.set(hit.chunkId, evidence);
          collected.push(evidence);
          pending.set(evidence.id, evidence);
        }
      }
    }
  }

  return { candidates: collected.slice(0, budget.maxCandidatesPerHop), neighbors };
}

export { computeTerms, gather };
