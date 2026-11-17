/**
 * 回答切片（AI-10 从 AskPanel 抽出）。
 *
 * 这些规则原来只能靠点界面验证。抽成纯函数后，「越界编号不渲染成链接」这条
 * 关乎用户会不会点到错误笔记的规矩，可以直接断言。
 */

import { describe, expect, it } from 'vitest';

import { expandCites, splitAnswer } from '../src/renderer/lib/answer-parts';

describe('expandCites', () => {
  it('单个、列表、区间', () => {
    expect(expandCites('1')).toEqual([1]);
    expect(expandCites('1,2')).toEqual([1, 2]);
    expect(expandCites('1，3')).toEqual([1, 3]);
    expect(expandCites('2-4')).toEqual([2, 3, 4]);
  });

  it('倒序区间与超过 50 条的区间不展开', () => {
    expect(expandCites('4-2')).toEqual([]);
    expect(expandCites('1-100')).toEqual([]);
  });

  it('0 与非数字被忽略', () => {
    expect(expandCites('0')).toEqual([]);
    expect(expandCites('a')).toEqual([]);
  });
});

describe('splitAnswer', () => {
  it('把引用切成独立片段，文字保持原顺序', () => {
    expect(splitAnswer('握手依赖冰线[1]，超时三十秒[2]。', 2)).toEqual([
      { text: '握手依赖冰线', cites: [] },
      { text: '', cites: [1] },
      { text: '，超时三十秒', cites: [] },
      { text: '', cites: [2] },
      { text: '。', cites: [] },
    ]);
  });

  it('越界编号保留为文字，不渲染成引用', () => {
    const parts = splitAnswer('结论[5]。', 2);
    expect(parts.every((part) => part.cites.length === 0)).toBe(true);
    expect(parts.map((part) => part.text).join('')).toBe('结论[5]。');
  });

  it('区间里只保留有效编号', () => {
    expect(splitAnswer('见[1-4]', 2)).toEqual([
      { text: '见', cites: [] },
      { text: '', cites: [1, 2] },
    ]);
  });

  it('没有证据时任何编号都不是引用', () => {
    expect(splitAnswer('见[1]', 0).every((part) => part.cites.length === 0)).toBe(true);
  });

  it('不含引用的回答原样返回一个文字片段，空串返回空数组', () => {
    expect(splitAnswer('没有引用', 3)).toEqual([{ text: '没有引用', cites: [] }]);
    expect(splitAnswer('', 3)).toEqual([]);
  });
});
