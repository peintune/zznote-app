/**
 * 深度检索的范围（AI-12）：三条路径都必须过同一个范围。
 *
 * 只限制第 0 跳是最容易写出的版本，也是错的：扩展词检索和图谱邻居是两条旁路，
 * 范围外的段落会从那里进来。这里用**真实索引 + 脚本化判定器**，专门构造
 * 「第 0 跳在范围内，但扩展词和链接指向范围外」的库，断言范围外的内容一条都进不了结果。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DOCUMENT_KINDS, VaultIndexer, segmentTerms } from '@zznote/index';
import { afterEach, describe, expect, it } from 'vitest';

import { DeepRetriever, type Budget, type JudgeFn } from '../src/index';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function makeVault(notes: Record<string, string>): Promise<VaultIndexer> {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-deepscope-'));
  roots.push(root);
  for (const [relPath, content] of Object.entries(notes)) {
    const file = path.join(root, relPath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  const indexer = new VaultIndexer({ vaultRoot: root });
  await indexer.reindexAll();
  return indexer;
}

const segmenter = { segment: segmentTerms, stopwords: new Set<string>() };

const budget: Partial<Budget> = {
  maxHops: 2,
  maxJudge: 4,
  maxCandidatesPerHop: 6,
  hop0Candidates: 8,
  contextTop: 3,
  expandTerms: 4,
  seedTop: 2,
  finalTop: 10,
  threshold: 0.3,
};

/** 判定器：所有候选都判成桥接段，让检索尽可能往外扩——最能暴露范围泄漏。 */
const everythingIsBridge: JudgeFn = async (input) => ({
  items: input.candidates.map((candidate) => ({
    id: candidate.id,
    score: 0.9,
    role: 'bridge' as const,
  })),
  sufficient: false,
  missing: '',
});

/**
 * 旁路夹具。
 *
 * 前一版夹具的问题：库太小，问题里的词就覆盖了所有文件，第 0 跳把 5 个文件全捞出来，
 * 第 1 跳候选数是 0——扩展词检索与图谱邻居两条旁路**根本没被走到**，
 * 去掉它们的范围参数测试也不红（破坏性验证发现的）。
 *
 * 要让旁路真的被走到，必须满足：
 * - 第 0 跳只命中「起点」一篇（问题里的词只在它里面出现）；
 * - 起点里有一个**问题里没有**的词（扩展词），这个词也出现在范围外的文件里；
 * - 一篇**不含任何问题词、也不含扩展词**的范围外笔记**链接到起点**，
 *   它只能经由图谱邻居（取 seed 的入链，再用它的标题搜索）被找到。
 * 这样范围外内容进入结果的**唯一途径**就是那两条旁路，范围参数少传一处就会泄漏。
 */
const bypassNotes = {
  // 起点：问题词「霜见」只在这里。含扩展词「冰晶」。
  '笔记/起点.md': '# 起点\n\n霜见协议使用冰晶装置。\n',
  // 范围内的另一篇：只含扩展词，第 1 跳应当能通过扩展词找到它。
  '笔记/同伴.md': '# 同伴\n\n冰晶装置的容量是三十。\n',
  // 范围外：含扩展词「冰晶」，但不含「霜见」。扩展词检索不带范围就会把它带进来。
  '别处/外部.md': '# 外部\n\n冰晶装置也出现在别处的记录里。\n',
  // 范围外：既不含「霜见」也不含「冰晶」，标题叫「远亲」，**链接到起点**。
  // 图谱邻居取的是 `backlinks(seed).linked`——「谁链接到了 seed」（入链），
  // 所以要它指向起点才会成为邻居，再用它的标题「远亲」去搜，把它带进来。
  '别处/远亲.md': '# 远亲\n\n这里讲的是完全无关的内容，仅仅提到 [[起点]]。\n',
};

describe('旁路必须真的被走到，范围才算守住了', () => {
  const query = '霜见协议';

  it('夹具自检：不带范围时，两条旁路各自带进了范围外的内容', async () => {
    const indexer = await makeVault(bypassNotes);
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve(query, { budget });

    // 第 0 跳只命中起点；后面的都来自旁路。
    const hop0 = result.evidence.filter((item) => item.hop === 0).map((item) => item.path);
    expect(hop0).toEqual(['笔记/起点.md']);
    // 走到了第 1 跳，且用了扩展词。
    expect(result.trace.hops.length).toBeGreaterThanOrEqual(2);
    expect(result.trace.hops[1]!.terms.length).toBeGreaterThan(0);
    // 两条旁路各带进一篇范围外的笔记。
    const paths = result.evidence.map((item) => item.path);
    expect(paths, '扩展词旁路应带进「别处/外部.md」').toContain('别处/外部.md');
    expect(paths, '图谱邻居旁路应带进「别处/远亲.md」').toContain('别处/远亲.md');
    indexer.close();
  });

  it('带范围：两条旁路都被挡住，范围内的扩展词结果仍然保留', async () => {
    const indexer = await makeVault(bypassNotes);
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve(query, { budget, scope: { folder: '笔记' } });

    const paths = result.evidence.map((item) => item.path);
    expect(paths).not.toContain('别处/外部.md');
    expect(paths).not.toContain('别处/远亲.md');
    // 范围内的第 1 跳照常工作：靠扩展词找到了「同伴」。
    expect(paths).toContain('笔记/同伴.md');
    indexer.close();
  });
});

/**
 * 下面这组用例守的是**第 0 跳**的范围，以及「范围内没有就返回空」。
 *
 * 它们**不能**证明扩展词与图谱邻居两条旁路有范围：这组夹具太小，第 0 跳就把全部文件捞完，
 * 旁路根本没被走到（破坏性验证发现的，见上面「旁路必须真的被走到」的说明）。
 * 旁路由上面那一组守。两组各管一块，别把这组当成「三条路径都测过了」。
 */
describe('第 0 跳的范围与「范围内没有就返回空」', () => {
  // 范围内：「笔记/」。范围外：别的目录与代码。
  // 「笔记/甲.md」提到「装置」，范围外的文件里也大量出现「装置」，
  // 并且「笔记/甲.md」用 [[乙]] 链接到范围外的「别处/乙.md」。
  const notes = {
    '笔记/甲.md': '# 甲\n\n霜见协议的握手依赖冰线装置，详见 [[乙]]。\n',
    '笔记/丙.md': '# 丙\n\n冰线装置默认三十秒后重置。\n',
    '别处/乙.md': '# 乙\n\n冰线装置的内部实现细节在别处记录。\n',
    '别处/丁.md': '# 丁\n\n装置的采购清单与握手无关。\n',
    'src/device.ts': 'const 装置 = "冰线装置"; // 握手\n',
  };

  it('不带范围：范围外的笔记与代码都会被检索到（对照组）', async () => {
    const indexer = await makeVault(notes);
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve('握手依赖什么装置', { budget });
    const paths = new Set(result.evidence.map((item) => item.path));
    // 对照组必须真的泄漏，否则下面的断言证明不了什么。
    expect([...paths].some((p) => !p.startsWith('笔记/'))).toBe(true);
    indexer.close();
  });

  it('文件夹范围：第 0 跳、扩展词、图谱邻居三处都不带出范围外的段落', async () => {
    const indexer = await makeVault(notes);
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve('握手依赖什么装置', {
      budget,
      scope: { folder: '笔记' },
    });

    expect(result.evidence.length).toBeGreaterThan(0);
    for (const item of result.evidence) {
      expect(item.path.startsWith('笔记/'), `范围外的段落进来了：${item.path}`).toBe(true);
    }
    // 多跳确实发生了（否则只测了第 0 跳）。
    expect(result.trace.hops.length).toBeGreaterThanOrEqual(2);
    indexer.close();
  });

  it('单文件范围：结果只有这一篇', async () => {
    const indexer = await makeVault(notes);
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve('握手依赖什么装置', {
      budget,
      scope: { file: '笔记/甲.md' },
    });
    expect(result.evidence.length).toBeGreaterThan(0);
    expect(new Set(result.evidence.map((item) => item.path))).toEqual(new Set(['笔记/甲.md']));
    indexer.close();
  });

  it('文档类范围：代码文件被排除，范围外目录的笔记保留', async () => {
    const indexer = await makeVault(notes);
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve('握手依赖什么装置', {
      budget,
      scope: { kinds: DOCUMENT_KINDS },
    });
    const paths = result.evidence.map((item) => item.path);
    expect(paths).not.toContain('src/device.ts');
    expect(paths.some((p) => p.startsWith('别处/'))).toBe(true);
    indexer.close();
  });

  it('范围内没有任何相关内容：返回空，不去范围外找', async () => {
    const indexer = await makeVault(notes);
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve('采购清单', { budget, scope: { folder: '笔记' } });
    // 「采购清单」只在 别处/丁.md 里。
    expect(result.evidence).toEqual([]);
    indexer.close();
  });
});

describe('图谱邻居的追踪记录', () => {
  it('范围外的邻居笔记不会通过 trace 泄漏给界面', async () => {
    const indexer = await makeVault({
      '笔记/甲.md': '# 甲\n\n握手依赖冰线装置，详见 [[乙]]。\n',
      '笔记/丙.md': '# 丙\n\n冰线装置默认三十秒。\n',
      '别处/乙.md': '# 乙\n\n冰线装置的内部实现。\n',
    });
    const deep = new DeepRetriever(indexer, everythingIsBridge, segmenter);
    const result = await deep.retrieve('握手依赖什么装置', {
      budget,
      scope: { folder: '笔记' },
    });
    // 邻居只用于「找候选」，找出的候选已被范围过滤；这里确认最终进入证据的都在范围内。
    // （`graphNeighbors` 本身不进 IPC 契约，见 ai-contracts：`.strict()` 拒绝它。）
    for (const item of result.evidence) expect(item.path.startsWith('笔记/')).toBe(true);
    indexer.close();
  });
});
