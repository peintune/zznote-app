/**
 * 相关笔记（AI-06）。
 *
 * 这是「不调 LLM」的那一半，所以它必须靠算法本身站得住：
 * 打分要能解释（每个命中带 `signals`）、结果要稳定（同分按路径）、
 * 已链接的要排除（用户已经建立过连接）。
 */

import { describe, expect, it } from 'vitest';

import {
  WEIGHTS,
  findRelated,
  splitTitle,
  type RelatedCandidate,
  type RelatedInput,
} from '../src/index';

function candidate(overrides: Partial<RelatedCandidate> = {}): RelatedCandidate {
  return {
    path: 'b.md',
    title: '无关笔记',
    terms: [],
    tags: [],
    outLinks: [],
    backlinks: [],
    ...overrides,
  };
}

function target(overrides: Partial<RelatedInput> = {}): RelatedInput {
  return {
    path: 'a.md',
    title: '缓存策略设计',
    terms: ['缓存', '策略', '命中率'],
    tags: ['技术'],
    outLinks: [],
    backlinks: [],
    ...overrides,
  };
}

describe('标题分词', () => {
  it('中文按二元组切', () => {
    expect(splitTitle('缓存策略')).toEqual(['缓存', '存策', '策略']);
  });

  it('英文按词切并小写', () => {
    expect(splitTitle('Cache Policy')).toEqual(['cache', 'policy']);
  });

  it('去掉 Markdown 标记', () => {
    expect(splitTitle('# 缓存 策略')).toEqual(['缓存', '策略']);
  });

  it('单字保留', () => {
    expect(splitTitle('火')).toEqual(['火']);
  });
});

describe('链接信号', () => {
  it('出链命中给最高分', () => {
    const hits = findRelated(target({ outLinks: ['B'] }), [candidate({ path: 'b.md' })]);
    expect(hits[0]!.score).toBe(WEIGHTS.link);
    expect(hits[0]!.signals[0]).toEqual({ type: 'link', direction: 'out' });
  });

  it('反链命中同样给最高分', () => {
    const hits = findRelated(target({ backlinks: ['b.md'] }), [candidate({ path: 'b.md' })]);
    expect(hits[0]!.signals[0]).toEqual({ type: 'link', direction: 'in' });
  });

  it('候选链接到目标也算相关（谁提到我）', () => {
    // A 不知道自己被 B 引用时（索引未更新），靠候选的 outLinks 也能发现。
    const hits = findRelated(target(), [candidate({ path: 'b.md', outLinks: ['a.md'] })]);
    expect(hits[0]!.signals).toContainEqual({ type: 'link', direction: 'in' });
  });

  it('已互链的笔记仍会出现（不是排除，而是最高分）', () => {
    // 排除已链接会让「相关笔记」少掉最有价值的一项。
    const hits = findRelated(target({ outLinks: ['b.md'] }), [candidate({ path: 'b.md' })]);
    expect(hits).toHaveLength(1);
  });
});

describe('词与标签信号', () => {
  it('标题重合按比例给分（不按个数）', () => {
    // 「缓存策略设计」→ 缓存/存策/策略/略设/设计（5 个）
    // 「缓存策略」    → 缓存/存策/策略（3 个），全都在目标标题的交集里。
    //
    // 按**较短一侧**的词数算比例：3/3 = 1，得满分。
    // 原来按个数 ×3 会给 9 分，导致「只共享一个字」的标题反超
    // 「正文四个词重合」的笔记（实测过的排序错误）。
    const hits = findRelated(target(), [candidate({ path: 'b.md', title: '缓存策略' })]);
    expect(hits[0]!.signals[0]).toMatchObject({ type: 'title', overlap: 3 });
    expect(hits[0]!.score).toBeCloseTo(WEIGHTS.title, 5);
  });

  it('标题只共享一个词时分数明显更低', () => {
    // 「缓存」与目标共享 1 个二元组，较短标题只有 1 个词 → 比例仍是 1。
    // 这是比例的边界：极短标题会被高估。用更真实的例子——
    // 「向量检索」（2 词）与「BM25 检索原理」（bm25/检索/索原/原理，4 词）
    // 只共享「检索」→ 1/4，得分 0.75。
    const one = findRelated(
      { path: 'a.md', title: 'BM25 检索原理', terms: [], tags: [], outLinks: [], backlinks: [] },
      [candidate({ path: 'b.md', title: '向量检索' })],
    );
    expect(one[0]!.score).toBeLessThan(WEIGHTS.title);
  });

  it('正文词重合需达到最小值', () => {
    // 只重合 1 个词太容易碰巧，不该算相关。
    const one = findRelated(target(), [candidate({ path: 'b.md', terms: ['缓存'] })]);
    expect(one).toHaveLength(0);

    const two = findRelated(target(), [candidate({ path: 'b.md', terms: ['缓存', '策略'] })]);
    expect(two).toHaveLength(1);
    expect(two[0]!.signals[0]).toMatchObject({ type: 'term', overlap: 2 });
  });

  it('共同标签给中等权重并列出标签名', () => {
    const hits = findRelated(target(), [candidate({ path: 'b.md', tags: ['技术'] })]);
    expect(hits[0]!.score).toBe(WEIGHTS.tag);
    expect(hits[0]!.signals[0]).toEqual({ type: 'tag', tags: ['技术'] });
  });

  it('多个信号叠加', () => {
    const hits = findRelated(target({ outLinks: ['b.md'] }), [
      candidate({ path: 'b.md', title: '缓存策略', terms: ['缓存', '策略'], tags: ['技术'] }),
    ]);
    // link 5 + title 3×(3/3) + term 2×1 + tag 2 = 12
    expect(hits[0]!.score).toBeCloseTo(
      WEIGHTS.link + WEIGHTS.title + WEIGHTS.term * 2 + WEIGHTS.tag,
      5,
    );
    expect(hits[0]!.signals).toHaveLength(4);
  });

  it('归一化路径与扩展名（a/B.md 与 b 视为同一个）', () => {
    const hits = findRelated(target({ backlinks: ['b'] }), [candidate({ path: 'B.md' })]);
    expect(hits).toHaveLength(1);
  });
});

describe('排序与过滤', () => {
  it('排除自己', () => {
    const hits = findRelated(target(), [candidate({ path: 'a.md', title: '缓存策略设计' })]);
    expect(hits).toHaveLength(0);
  });

  it('零分的候选不返回', () => {
    expect(findRelated(target(), [candidate()])).toEqual([]);
  });

  it('按分数降序', () => {
    const hits = findRelated(target(), [
      candidate({ path: 'low.md', tags: ['技术'] }),
      candidate({ path: 'high.md', backlinks: [], tags: ['技术'], terms: ['缓存', '策略'] }),
    ]);
    expect(hits[0]!.path).toBe('high.md');
  });

  it('同分按路径排序（结果稳定）', () => {
    // 用无关的标题，避免标题二元组意外加分。
    const hits = findRelated(target(), [
      // 标题都不与目标重合，唯一信号是共同标签 → 同分。
      candidate({ path: 'z.md', title: '甲笔记', tags: ['技术'] }),
      candidate({ path: 'm.md', title: '乙笔记', tags: ['技术'] }),
    ]);
    expect(hits.map((hit) => hit.path)).toEqual(['m.md', 'z.md']);
  });

  it('limit 生效', () => {
    const candidates = Array.from({ length: 20 }, (_, index) =>
      candidate({ path: `n${index}.md`, tags: ['技术'] }),
    );
    expect(findRelated(target(), candidates, { limit: 3 })).toHaveLength(3);
  });
});
