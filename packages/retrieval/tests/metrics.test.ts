/**
 * 指标计算（RET-03）。
 *
 * 这些测试的重点不是「算出正确数字」这么简单，而是把几个**容易做错的口径**钉住：
 * 多跳题的「命中」到底算 1 篇还是全部、没跑出结果的题算不算分母、
 * 二跳召回在单跳题上该返回什么。口径一错，评测就会给出看起来合理但错误的结论。
 */

import { describe, expect, it } from 'vitest';

import {
  MULTI_HOP_MIN_GAIN,
  SYNONYM_MAX_DROP,
  compare,
  coverageAt,
  hop2Recall,
  normalizePath,
  percentile,
  recallAt,
  summarize,
  type EvalQuestion,
  type EvalRun,
} from '../src/index';

function question(overrides: Partial<EvalQuestion> = {}): EvalQuestion {
  return { id: 'q1', query: '问题', gold: ['a.md'], kind: 'single', ...overrides };
}

function run(overrides: Partial<EvalRun> = {}): EvalRun {
  return {
    id: 'q1',
    kind: 'single',
    retrieved: ['a.md'],
    ms: 10,
    judgeCalls: 0,
    inputTokens: 0,
    ...overrides,
  };
}

describe('路径归一化', () => {
  it('统一反斜杠与常见前缀', () => {
    expect(normalizePath('a\\b.md')).toBe('a/b.md');
    expect(normalizePath('./a.md')).toBe('a.md');
    expect(normalizePath('/a.md')).toBe('a.md');
  });
});

describe('Recall / Coverage 的口径', () => {
  it('Recall@k 是「至少命中一篇」，多跳题只要命中一篇就算 1', () => {
    const multi = question({ gold: ['a.md', 'b.md'], kind: 'multi-hop' });
    const onlyFirst = run({ retrieved: ['a.md', 'x.md'] });
    expect(recallAt(onlyFirst, multi.gold, 10)).toBe(1);
    // 但 Coverage 只有一半——这才是多跳题的真实表现。
    expect(coverageAt(onlyFirst, multi.gold, 10)).toBe(0.5);
  });

  it('Coverage@k 全命中才是 1', () => {
    const multi = question({ gold: ['a.md', 'b.md'], kind: 'multi-hop' });
    expect(coverageAt(run({ retrieved: ['b.md', 'a.md'] }), multi.gold, 10)).toBe(1);
  });

  it('k 是硬边界：第 k+1 位上的命中不算', () => {
    const retrieved = ['x.md', 'y.md', 'a.md'];
    expect(recallAt(run({ retrieved }), ['a.md'], 2)).toBe(0);
    expect(recallAt(run({ retrieved }), ['a.md'], 3)).toBe(1);
  });

  it('gold 为空时 Coverage 是 0 而不是 NaN', () => {
    // 空 gold 是数据集的错误，但指标函数不该因此产生 NaN 污染平均值。
    expect(coverageAt(run(), [], 10)).toBe(0);
  });
});

describe('二跳召回', () => {
  it('单跳题返回 null（不参与平均），避免把单跳算成「二跳全过」', () => {
    expect(hop2Recall(run(), ['a.md'], 10)).toBeNull();
  });

  it('多跳题只看第一个之外的 gold', () => {
    const gold = ['a.md', 'b.md', 'c.md'];
    // 只捞到第一个和第三个 → 第二跳的 2 篇里命中 1 篇。
    expect(hop2Recall(run({ retrieved: ['a.md', 'c.md'] }), gold, 10)).toBe(0.5);
    expect(hop2Recall(run({ retrieved: ['a.md'] }), gold, 10)).toBe(0);
  });
});

describe('分位数', () => {
  it('单值与原样返回', () => {
    expect(percentile([7], 50)).toBe(7);
    expect(percentile([], 95)).toBe(0);
  });

  it('线性插值', () => {
    const values = [1, 2, 3, 4, 5];
    expect(percentile(values, 50)).toBe(3);
    expect(percentile(values, 0)).toBe(1);
    expect(percentile(values, 100)).toBe(5);
    expect(percentile(values, 25)).toBe(2);
  });
});

describe('summarize 的分母', () => {
  it('没跑出结果的题按「全没命中」计入分母', () => {
    // 关键：如果只统计有结果的题，删掉难例就能刷分。
    const questions = [
      question({ id: 'q1', gold: ['a.md'] }),
      question({ id: 'q2', gold: ['b.md'] }),
    ];
    const summary = summarize(questions, [run({ id: 'q1', retrieved: ['a.md'] })]);
    expect(summary.count).toBe(2);
    expect(summary.recall10).toBe(0.5);
  });

  it('按题型拆开后各自的分母正确', () => {
    const questions = [
      question({ id: 's1', kind: 'single', gold: ['a.md'] }),
      question({ id: 's2', kind: 'single', gold: ['b.md'] }),
      question({ id: 'm1', kind: 'multi-hop', gold: ['c.md', 'd.md'] }),
      question({ id: 'y1', kind: 'synonym', gold: ['e.md'] }),
    ];
    const runs = [
      run({ id: 's1', kind: 'single', retrieved: ['a.md'] }),
      run({ id: 's2', kind: 'single', retrieved: ['x.md'] }),
      run({ id: 'm1', kind: 'multi-hop', retrieved: ['c.md', 'd.md'] }),
      run({ id: 'y1', kind: 'synonym', retrieved: ['x.md'] }),
    ];
    const summary = summarize(questions, runs);
    expect(summary.byKind.single.count).toBe(2);
    expect(summary.byKind.single.recall10).toBe(0.5);
    expect(summary.byKind['multi-hop'].coverage10).toBe(1);
    expect(summary.byKind.synonym.recall10).toBe(0);
  });
});

describe('compare 的验收门槛', () => {
  /** 构造一个 summary：多跳与近义词的 Recall@10 直接给值，其余填 0。 */
  function summaryWith(multiHop: number, synonym: number) {
    return {
      count: 10,
      recall5: 0.5,
      recall10: 0.5,
      coverage10: 0.5,
      hop2Recall: 0.5,
      avgJudgeCalls: 0,
      avgInputTokens: 0,
      p50: 1,
      p95: 2,
      byKind: {
        single: { count: 1, recall5: 1, recall10: 1, coverage10: 1 },
        'multi-hop': { count: 1, recall5: multiHop, recall10: multiHop, coverage10: multiHop },
        synonym: { count: 1, recall5: synonym, recall10: synonym, coverage10: synonym },
      },
    };
  }

  it('多跳达标 + 近义词不退步 → 通过', () => {
    const result = compare(summaryWith(0.5, 0.5), summaryWith(0.7, 0.5));
    expect(result.pass).toBe(true);
    expect(result.delta['multiHop.recall10']).toBeCloseTo(0.2);
  });

  it('多跳提升不足门槛 → 不通过，并说明差多少', () => {
    const result = compare(summaryWith(0.5, 0.5), summaryWith(0.55, 0.5));
    expect(result.pass).toBe(false);
    expect(result.reasons[0]).toContain(`${MULTI_HOP_MIN_GAIN * 100} 个点`);
  });

  it('近义词退步超过允许值 → 不通过', () => {
    const result = compare(summaryWith(0.5, 0.5), summaryWith(0.9, 0.4));
    expect(result.pass).toBe(false);
    expect(result.reasons.some((reason) => reason.includes('近义词'))).toBe(true);
  });

  it('近义词小幅退步（在容忍范围内）仍可通过', () => {
    const result = compare(summaryWith(0.5, 0.5), summaryWith(0.9, 0.5 - SYNONYM_MAX_DROP / 2));
    expect(result.pass).toBe(true);
  });
});
