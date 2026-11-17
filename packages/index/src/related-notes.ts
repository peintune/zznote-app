/**
 * 相关笔记的组合逻辑（AI-07）。
 *
 * 从 `indexer.ts` 抽出：这个流程要串「取标签 → 两路找候选 → 合并 → 补链接
 * → 打分」，二十多行加上注释会让 `indexer.ts` 超过 400 行上限。
 *
 * ## 为什么分三步而不是一次算完
 *
 * 1. **候选集**（SQL）：标签 + 正文词两路，缩到几十条；
 * 2. **必然相关**（SQL）：出链与反链。这两类不参与打分排序，直接补在最前面
 *    ——用户明确建立过的连接不该和「词碰巧重合」混在一起比分数；
 * 3. **打分**（纯函数 `findRelated`）：四信号加权。
 *
 * 第 3 步在 `packages/ai`，这里不 import 它：`@zznote/index` 不能依赖 `@zznote/ai`
 * （依赖方向是 shared ← core ← index），所以打分由调用方传入。
 *
 * ## 为什么「目标笔记的词」要调用方给
 *
 * `terms` 来自目标笔记的正文分词。索引里存的是 `chunks.seg`（分好的词），
 * 但要拿「这篇笔记的高频词」，需要跨块统计——这个统计放在这里做，
 * 用 `term_df` 的 IDF 加权，取 top N。
 */

import type { IndexStore } from './store';
import {
  candidatesByTag,
  candidatesByTerms,
  chunkSegmentsOf,
  outLinksOf,
  tagsOfMany,
} from './related';
import { queryTagsOf } from './graph';

/** 打分结果的形状（与 `@zznote/ai` 的 `RelatedHit` 结构一致）。 */
export interface RelatedHitShape {
  path: string;
  title: string;
  score: number;
  /** 命中信号，界面用来显示「为什么推荐」。 */
  signals: unknown[];
}

/** 打分函数：由调用方注入（`@zznote/ai` 的 `findRelated`）。 */
export type ScoreFn = (
  target: RelatedCandidates['target'],
  candidates: RelatedCandidates['candidates'],
  options: { limit: number },
) => RelatedHitShape[];

/** 返回给调用方的候选（已合并去重，未打分）。 */
export interface RelatedCandidates {
  /** 参与打分的候选。 */
  candidates: {
    path: string;
    title: string;
    terms: string[];
    tags: string[];
    outLinks: string[];
    backlinks: string[];
  }[];
  /** 目标笔记自己的数据（打分需要）。 */
  target: {
    path: string;
    title: string;
    terms: string[];
    tags: string[];
    outLinks: string[];
    backlinks: string[];
  };
}

/** 每路候选的数量上限。两路加起来最多 2 倍，去重后通常几十条。 */
const PER_ROUTE = 40;

/** 目标笔记取多少个高频词去查（太多会让 FTS 查询过长、召回噪声变大）。 */
const TARGET_TERMS = 12;

/**
 * 收集相关笔记的候选集。
 *
 * @param store 已打开的索引
 * @param path 目标笔记路径
 * @param title 目标笔记标题（标题词是很强的信号，由调用方从 frontmatter 取）
 */
export function collectRelated(store: IndexStore, path: string, title: string): RelatedCandidates {
  // 通过 `raw` 取连接：这一组查询都是独立只读 SQL（见 `raw` 的说明）。
  const db = store.raw;
  const tags = queryTagsOf(db, path);
  const outLinks = outLinksOf(db, path);
  const backlinks = store.backlinks(path).map((item) => item.path);

  // 目标笔记的高频词：按 `term_df` 的 IDF 排序的词表。
  //
  // 没有直接从 `chunks.seg` 统计词频，而是用「该文件的所有块」的 seg 合并后
  // 取词——`seg` 是分好的词串，空格分隔，这一步是纯字符串处理，不涉及分词。
  const terms = topTermsOf(store, path);

  // 两路候选：共同标签（便宜且强）+ 正文词命中（覆盖「没打标签但内容相关」）。
  const byTag = candidatesByTag(db, tags, path, PER_ROUTE);
  const byTerm = candidatesByTerms(db, terms, path, PER_ROUTE);

  // 合并去重，同时累加正文命中块数作为排序提示。
  const hitChunks = new Map<string, number>();
  for (const row of byTerm) hitChunks.set(row.path, row.hitChunks);

  const paths = new Set<string>();
  for (const row of byTag) paths.add(row.path);
  for (const row of byTerm) paths.add(row.path);
  // 链接关系里的笔记也进候选（它们必须出现在结果里，但分数由 link 信号给）。
  for (const target of outLinks) paths.add(target);
  for (const source of backlinks) paths.add(source);
  paths.delete(path);

  const titles = new Map<string, string>();
  for (const row of byTag) titles.set(row.path, row.title);
  for (const item of store.listPaths(2000)) titles.set(item.path, item.title);

  const tagMap = tagsOfMany(db, [...paths]);
  const selected = [...paths].slice(0, PER_ROUTE * 3);

  const candidates = selected.map((candidatePath) => ({
    path: candidatePath,
    title: titles.get(candidatePath) ?? candidatePath,
    terms: topTermsOf(store, candidatePath),
    tags: tagMap.get(candidatePath) ?? [],
    outLinks: outLinksOf(db, candidatePath),
    backlinks: store.backlinks(candidatePath).map((item) => item.path),
  }));

  return {
    candidates,
    target: { path, title, terms, tags, outLinks, backlinks },
  };
}

/**
 * 相关笔记（对外入口）。
 *
 * 打分逻辑由 `score` 注入：`@zznote/index` 不能依赖 `@zznote/ai`
 * （依赖方向是 shared ← core ← index），所以把纯函数传进来。
 */
export function relatedNotes(
  store: IndexStore,
  path: string,
  title: string,
  score: ScoreFn,
  limit = 10,
): RelatedHitShape[] {
  const { candidates, target } = collectRelated(store, path, title);
  return score(target, candidates, { limit });
}

/**
 * 取一篇笔记的高频词。
 *
 * `chunks.seg` 存的是分好词的空格分隔串。这里把该文件所有块的 seg 拼起来，
 * 按出现次数排序取前 N——注意**不能用 `term_df` 反查**（那是全库文档频率，
 * 不是本文件的词频）。
 */
function topTermsOf(store: IndexStore, path: string): string[] {
  const segments = chunkSegmentsOf(store.raw, path);
  if (segments.length === 0) return [];

  const counts = new Map<string, number>();
  for (const segment of segments) {
    for (const term of segment.split(/\s+/)) {
      // 单字词噪声大（「的」「了」虽然已在停用词里，但索引可能残留），
      // 而相关笔记需要的是能表达「同一主题」的词。
      if (term.length < 2) continue;
      counts.set(term, (counts.get(term) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, TARGET_TERMS)
    .map(([term]) => term);
}
