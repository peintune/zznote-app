/**
 * 反链的编排（ED-05）。
 *
 * 从 `indexer.ts` 抽出来：`VaultIndexer` 负责「文件 → 块」的写入，
 * 而反链是「读」且有自己的一套两步流程（粗筛 + 回原文精确判定），
 * 混在一起会同时把两个文件推向行数上限。
 *
 * 关键设计：**`chunks` 表只当粗筛**。
 * `chunkMarkdown` 为检索服务会把 `[[链接]]`、围栏标记、行内代码全部降噪，
 * 所以 `chunks.text` 里分不清「`[[产品需求]]`」与「正文里的产品需求」、
 * 也分不清代码块内外。E2E 抓到过：写了一篇 `[[产品需求]]` 的笔记被算成
 * 「纯文本提及」。因此精确判定必须回到磁盘原文。
 */

import { parseFrontmatter, resolveInVault } from '@zznote/core';
import { readFile } from 'node:fs/promises';

import { mentionsFromChunks, type BacklinkHit, type ChunkCandidate } from './mentions';
import type { BacklinkSource } from './graph';
import type { IndexStore } from './store';

/** 反链结果：两块分开给（手册 04 的面板就是两组）。 */
export interface BacklinksResult {
  linked: BacklinkSource[];
  mentioned: BacklinkHit[];
}

/** 读一篇笔记的正文（去掉 frontmatter 以对齐行号）。 */
export type BodyReader = (relPath: string) => Promise<string | null>;

/** 造一个基于笔记库的文件读取器（所有读取都过路径守卫）。 */
export function createBodyReader(vaultRoot: string): BodyReader {
  return async (relPath) => {
    try {
      const resolved = await resolveInVault(vaultRoot, relPath);
      if (!resolved.exists) return null;
      return parseFrontmatter(await readFile(resolved.absolute, 'utf8')).body;
    } catch {
      // 单篇读失败不该让整个反链面板报错。
      return null;
    }
  };
}

/**
 * 收集反链。
 *
 * @param limit 粗筛阶段每个短语最多取多少块。反链面板不需要穷举全库，
 *              200 块已覆盖「几十篇笔记提到我」的常见情形。
 */
export async function collectBacklinks(
  store: IndexStore,
  readBody: BodyReader,
  relPath: string,
  phrases: readonly string[],
  limit = 200,
): Promise<BacklinksResult> {
  const linked = store.backlinks(relPath);
  if (phrases.length === 0) return { linked, mentioned: [] };

  // ① 粗筛：哪些文件提到过这些短语。
  const candidates = new Set<string>();
  for (const phrase of phrases) {
    for (const chunk of store.chunksContaining(phrase, limit)) {
      if (chunk.path !== relPath) candidates.add(chunk.path);
    }
  }
  if (candidates.size === 0) return { linked, mentioned: [] };

  // ② 已经链接到本文的文件属于第一组，不重复出现在「提而未链」里。
  const linkedPaths = new Set(linked.map((item) => item.path));

  // ③ 精确判定：读原文，代码块里的不算、`[[...]]` 里的算「已链接」。
  const bodies: ChunkCandidate[] = [];
  for (const candidate of candidates) {
    if (linkedPaths.has(candidate)) continue;
    const body = await readBody(candidate);
    if (body !== null) bodies.push({ path: candidate, text: body, startLine: 1 });
  }

  return { linked, mentioned: mentionsFromChunks(bodies, phrases, relPath) };
}
