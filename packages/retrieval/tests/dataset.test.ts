/**
 * 数据集校验（RET-03）。
 *
 * 校验器的价值全在「能不能拦住错误标注」上，所以这里的测试大多是**反例**：
 * 每一条对应一种真实会发生的标注错误。如果这些断言放松了，评测分数就不可信了。
 */

import { describe, expect, it } from 'vitest';

import { DatasetError, validateDataset } from '../src/index';

const base = { datasetPath: 'test.json' };

/** 一份三类题齐全的合法数据集（校验要求每类至少一题）。 */
function valid(): unknown[] {
  return [
    { id: 's1', query: '问单跳', gold: ['a.md'], kind: 'single' },
    { id: 'm1', query: '问多跳', gold: ['b.md', 'c.md'], kind: 'multi-hop' },
    { id: 'y1', query: '问近义', gold: ['d.md'], kind: 'synonym' },
  ];
}

describe('合法数据集', () => {
  it('通过并保留 note', () => {
    const questions = validateDataset(
      [...valid(), { id: 's2', query: '再问', gold: ['e.md'], kind: 'single', note: '标注理由' }],
      base,
    );
    expect(questions).toHaveLength(4);
    expect(questions.find((question) => question.id === 's2')?.note).toBe('标注理由');
  });

  it('接受 `{ questions: [...] }` 包装', () => {
    expect(validateDataset({ questions: valid() }, base)).toHaveLength(3);
  });
});

describe('拦住的标注错误', () => {
  const cases: { name: string; patch: unknown[]; expect: string }[] = [
    {
      name: 'id 重复',
      patch: [...valid(), { id: 's1', query: '重复 id', gold: ['f.md'], kind: 'single' }],
      expect: 'id 重复',
    },
    {
      name: '缺少 query',
      patch: [...valid(), { id: 's3', gold: ['f.md'], kind: 'single' }],
      expect: '缺少 query',
    },
    {
      name: 'gold 为空数组',
      patch: [...valid(), { id: 's3', query: '问', gold: [], kind: 'single' }],
      expect: 'gold 必须是非空路径数组',
    },
    {
      name: 'kind 写错',
      patch: [...valid(), { id: 's3', query: '问', gold: ['f.md'], kind: 'multi' }],
      expect: 'kind 必须是',
    },
    {
      name: 'multi-hop 只有 1 个 gold',
      patch: [...valid(), { id: 'm2', query: '问', gold: ['f.md'], kind: 'multi-hop' }],
      expect: '至少要 2 个',
    },
    {
      name: 'single 有多个 gold',
      patch: [...valid(), { id: 's3', query: '问', gold: ['f.md', 'g.md'], kind: 'single' }],
      expect: '应改用 multi-hop',
    },
    {
      name: 'gold 指向不存在的文件',
      patch: valid(),
      expect: '在笔记库里不存在',
    },
  ];

  for (const item of cases) {
    it(item.name, () => {
      const existingPaths = item.expect.includes('不存在') ? ['a.md', 'b.md', 'c.md'] : undefined;
      expect(() =>
        validateDataset(item.patch, { ...base, ...(existingPaths ? { existingPaths } : {}) }),
      ).toThrow(DatasetError);
      expect(() =>
        validateDataset(item.patch, { ...base, ...(existingPaths ? { existingPaths } : {}) }),
      ).toThrow(new RegExp(item.expect));
    });
  }

  it('缺少某一类题', () => {
    // 只有单跳题时无法评估多跳能力，对比也会失去意义。
    expect(() =>
      validateDataset([{ id: 's1', query: '问', gold: ['a.md'], kind: 'single' }], base),
    ).toThrow(/缺少 kind=multi-hop/);
  });

  it('一次列出全部问题而不是只报第一个', () => {
    try {
      validateDataset(
        [
          { id: 's1', query: '', gold: [], kind: 'bogus' },
          { id: 's1', query: 'q', gold: ['x.md'], kind: 'single' },
        ],
        base,
      );
      expect.unreachable('应当抛错');
    } catch (error) {
      expect(error).toBeInstanceOf(DatasetError);
      const { problems } = error as DatasetError;
      // 「缺 query」「gold 空」「kind 错」三处 + 后面重复 id 与题型缺失，至少 4 条。
      expect(problems.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('非数组顶层直接拒绝', () => {
    expect(() => validateDataset({ foo: 1 }, base)).toThrow(/顶层必须是数组/);
    expect(() => validateDataset([], base)).toThrow(/数据集为空/);
  });
});
