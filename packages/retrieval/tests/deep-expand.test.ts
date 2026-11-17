/**
 * 扩展词计算（RET-02）。
 *
 * ## 用真实分词器，不要自己搓
 *
 * 第一版这里用 `split(空格)` 模拟分词，结果测的是假的分词器。实际的
 * `Intl.Segmenter` 行为很不一样：
 *
 * ```
 * '寒潮握手' → [寒潮, 握手]        // 虚构词被切开
 * '缓存'     → [缓, 存]            // 常用词反而切成单字！
 * '策略'     → [策略]              // 词典里有才是一个词
 * ```
 *
 * 而单字会被 `expandTerms` 过滤掉。所以**测试必须用真实分词器的真实切分结果**，
 * 否则「这个扩展词能不能产出」的结论完全不成立。
 *
 * 这里用的词来自实测：`策略`/`排序`/`规则`/`协议`/`实现`/`索引`/`冲突`/`合并`/
 * `增量`/`同步` 都是单个 token。
 */

import { describe, expect, it } from 'vitest';

import { segmentTerms } from '@zznote/index';

import { expandTerms } from '../src/index';

const segment = segmentTerms;

const options = (overrides: Partial<Parameters<typeof expandTerms>[1]> = {}) => ({
  // 问题里用「协议实现」，它们不能出现在扩展词里。
  question: '协议实现',
  totalChunks: 100,
  // 默认每词出现在 5 个块里（远低于 10% 高频阈值）。
  documentFrequency: () => 5,
  segment,
  stopwords: new Set<string>(),
  limit: 8,
  ...overrides,
});

describe('前置：确认真实分词结果符合预期', () => {
  it('测试用的词确实是单个 token', () => {
    // 这条断言保护整个文件的前提：如果分词器升级导致切分变化，
    // 下面的测试全部失去意义，必须在这里先失败。
    expect(segment('策略 排序 规则 协议 实现 索引 冲突 合并 增量 同步')).toEqual([
      '策略',
      '排序',
      '规则',
      '协议',
      '实现',
      '索引',
      '冲突',
      '合并',
      '增量',
      '同步',
    ]);
  });

  it('虚构的四字词会被切成两段（这解释了为什么不能用虚构词做测试）', () => {
    expect(segment('寒潮握手')).toEqual(['寒潮', '握手']);
  });
});

describe('基本行为', () => {
  it('空 seeds 返回空', () => {
    expect(expandTerms([], options())).toEqual([]);
  });

  it('按权重降序返回并带来源', () => {
    const terms = expandTerms([{ id: 'c1', text: '策略 策略 策略 排序', score: 0.9 }], options());
    expect(terms[0]!.term).toBe('策略');
    expect(terms[0]!.from).toBe('c1');
    expect(terms.map((term) => term.term)).toContain('排序');
  });

  it('高判定分的 seed 贡献更大权重', () => {
    const high = expandTerms([{ id: 'hi', text: '策略', score: 1 }], options({ limit: 1 }));
    const low = expandTerms([{ id: 'lo', text: '策略', score: 0.1 }], options({ limit: 1 }));
    // 论文 Eq.3：w = 0.5 + 0.5·s/max(s)。
    expect(high[0]!.weight).toBeGreaterThan(low[0]!.weight);
  });
});

describe('必须过滤的词', () => {
  it('问题里已有的词不作为扩展词', () => {
    // 用问题里的词检索只会拿回已经看过的段落。
    const terms = expandTerms([{ id: 'c1', text: '协议 实现 策略', score: 1 }], options());
    const termsText = terms.map((term) => term.term);
    expect(termsText).not.toContain('协议');
    expect(termsText).not.toContain('实现');
    expect(termsText).toContain('策略');
  });

  it('停用词被排除', () => {
    const terms = expandTerms([{ id: 'c1', text: '策略 排序', score: 1 }], {
      ...options(),
      stopwords: new Set(['排序']),
    });
    expect(terms.map((term) => term.term)).toEqual(['策略']);
  });

  it('单字被排除', () => {
    // 真实分词器会把「缓存」切成「缓」「存」两个单字。
    const terms = expandTerms([{ id: 'c1', text: '缓存 策略', score: 1 }], options());
    expect(terms.map((term) => term.term)).toEqual(['策略']);
  });

  it('纯数字被排除', () => {
    const terms = expandTerms([{ id: 'c1', text: '2026 策略', score: 1 }], options());
    expect(terms.map((term) => term.term)).toEqual(['策略']);
  });

  it('df=0 的词被排除（词库没有它，检索必然空）', () => {
    const terms = expandTerms([{ id: 'c1', text: '策略 排序', score: 1 }], {
      ...options(),
      documentFrequency: (term) => (term === '排序' ? 0 : 5),
    });
    expect(terms.map((term) => term.term)).toEqual(['策略']);
  });

  it('频率超过 10% 的高频词被排除（无区分度）', () => {
    const terms = expandTerms([{ id: 'c1', text: '策略 排序', score: 1 }], {
      ...options(),
      // 100 个块里出现 50 次 = 50%，远超阈值。
      documentFrequency: (term) => (term === '排序' ? 50 : 5),
    });
    expect(terms.map((term) => term.term)).toEqual(['策略']);
  });
});

describe('权重计算', () => {
  it('词频越高权重越大', () => {
    const once = expandTerms([{ id: 'c1', text: '策略', score: 1 }], options({ limit: 1 }));
    const thrice = expandTerms(
      [{ id: 'c1', text: '策略 策略 策略', score: 1 }],
      options({ limit: 1 }),
    );
    expect(thrice[0]!.weight).toBeGreaterThan(once[0]!.weight);
  });

  it('df 越低（越稀有）权重越大', () => {
    const common = expandTerms(
      [{ id: 'c1', text: '策略', score: 1 }],
      options({ documentFrequency: () => 8, limit: 1 }),
    );
    const rare = expandTerms(
      [{ id: 'c1', text: '策略', score: 1 }],
      options({ documentFrequency: () => 1, limit: 1 }),
    );
    expect(rare[0]!.weight).toBeGreaterThan(common[0]!.weight);
  });

  it('limit 生效', () => {
    const terms = expandTerms(
      [{ id: 'c1', text: '策略 排序 规则 索引 冲突', score: 1 }],
      options({ limit: 3 }),
    );
    expect(terms).toHaveLength(3);
  });
});
