/**
 * 块对齐算法专项测试（ADR 0006 最大风险点）。
 *
 * `alignBlocks` 决定「哪些块算被编辑」，直接决定保真输出是否正确。
 */

import { describe, expect, it } from 'vitest';

import { alignBlocks, lcsMatch } from '../src/session';

describe('lcsMatch', () => {
  it('完全相同', () => {
    expect(lcsMatch(['a', 'b'], ['a', 'b'])).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });

  it('找出共同子序列，跳过改动项', () => {
    // A 被改掉，B、C 保留。
    expect(lcsMatch(['A', 'B', 'C'], ['X', 'B', 'C'])).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it('完全无公共项', () => {
    expect(lcsMatch(['A'], ['B'])).toEqual([]);
  });

  it('空序列', () => {
    expect(lcsMatch([], [])).toEqual([]);
    expect(lcsMatch(['a'], [])).toEqual([]);
    expect(lcsMatch([], ['a'])).toEqual([]);
  });
});

describe('alignBlocks', () => {
  it('未变化时全部保留', () => {
    const result = alignBlocks(['a', 'b'], ['a', 'b']);
    expect(result.kept).toEqual([
      { oldIndex: 0, newIndex: 0 },
      { oldIndex: 1, newIndex: 1 },
    ]);
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
  });

  it('改写一块时保留块身份，不拆成删除+新增', () => {
    const result = alignBlocks(['A', 'B', 'C'], ['A', 'X', 'C']);
    // B 与 X 配对为「改写」，不是删 B 增 X。
    expect(result.kept).toEqual([
      { oldIndex: 0, newIndex: 0 },
      { oldIndex: 1, newIndex: 1 },
      { oldIndex: 2, newIndex: 2 },
    ]);
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
  });

  it('删除中间一块不会让后序块错位', () => {
    const result = alignBlocks(['A', 'B', 'C'], ['A', 'C']);
    expect(result.kept).toEqual([
      { oldIndex: 0, newIndex: 0 },
      { oldIndex: 2, newIndex: 1 },
    ]);
    expect(result.removed).toEqual([1]);
    expect(result.added).toEqual([]);
  });

  it('末尾新增一块', () => {
    const result = alignBlocks(['A', 'B'], ['A', 'B', 'N']);
    expect(result.kept.length).toBe(2);
    expect(result.added).toEqual([2]);
    expect(result.removed).toEqual([]);
  });

  it('开头新增一块', () => {
    const result = alignBlocks(['A', 'B'], ['N', 'A', 'B']);
    expect(result.kept).toEqual([
      { oldIndex: 0, newIndex: 1 },
      { oldIndex: 1, newIndex: 2 },
    ]);
    expect(result.added).toEqual([0]);
  });

  it('中间新增一块', () => {
    const result = alignBlocks(['A', 'C'], ['A', 'N', 'C']);
    expect(result.kept).toEqual([
      { oldIndex: 0, newIndex: 0 },
      { oldIndex: 1, newIndex: 2 },
    ]);
    expect(result.added).toEqual([1]);
  });

  it('删除全部块', () => {
    const result = alignBlocks(['A', 'B'], []);
    expect(result.kept).toEqual([]);
    expect(result.removed).toEqual([0, 1]);
  });

  it('从空文档新增', () => {
    const result = alignBlocks([], ['A', 'B']);
    expect(result.kept).toEqual([]);
    expect(result.added).toEqual([0, 1]);
  });

  it('重复内容也能正确归类（不会多删或多增）', () => {
    // 两个内容相同的段落，新序列只剩一个。
    // 文本无法区分是哪一块被删，只要「保留 2 块、删 1 块」且 Q 与末块配对即正确。
    const result = alignBlocks(['P', 'P', 'Q'], ['P', 'Q']);
    expect(result.kept).toHaveLength(2);
    expect(result.removed).toHaveLength(1);
    expect(result.added).toEqual([]);
    // Q 必须配到新下标 1。
    expect(result.kept.find((pair) => pair.newIndex === 1)?.oldIndex).toBe(2);
  });

  it('同时有增删与改写时各自归类正确', () => {
    // 旧：A B C D → 新：A X D N（B 改写为 X，C 删除，末尾新增 N）
    const result = alignBlocks(['A', 'B', 'C', 'D'], ['A', 'X', 'D', 'N']);
    expect(result.kept).toEqual([
      { oldIndex: 0, newIndex: 0 },
      { oldIndex: 1, newIndex: 1 },
      { oldIndex: 3, newIndex: 2 },
    ]);
    expect(result.removed).toEqual([2]);
    expect(result.added).toEqual([3]);
  });
});
