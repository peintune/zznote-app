/**
 * 证据的构造工具（RET-02）。
 *
 * `deep.ts` 与 `hops.ts` 都要把索引返回的块级命中转成 `Evidence`，
 * 放在任一文件里都会让另一个反向依赖。
 */

import type { Evidence } from './types';

/** 索引返回的块级命中（与 `@zznote/index` 的 `SearchHit` 同形）。 */
export interface SearchHitLike {
  path: string;
  title: string;
  chunkId: number;
  headingPath: string;
  text: string;
  score: number;
}

/** 把索引命中转成证据。`id` 用 chunkId 保证同一次检索内稳定。 */
export function toEvidence(hit: SearchHitLike, hop: number, rank: number): Evidence {
  return {
    id: `c${hit.chunkId}`,
    path: hit.path,
    title: hit.title,
    chunkId: hit.chunkId,
    headingPath: hit.headingPath,
    text: hit.text,
    bm25: hit.score,
    score: null,
    role: null,
    hop,
    firstRank: rank,
  };
}
