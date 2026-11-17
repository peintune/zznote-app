/**
 * 问笔记的模式决策（AI-08）。
 *
 * 这三条断言守的是一条产品规矩：**不许承诺做不到的事**。
 * 没配 AI 时说「AI 回答」、或者把检索结果包装成回答，都是欺骗用户。
 * 文案很容易在后续改动中被写回去，所以把它固化成测试。
 */

import { describe, expect, it } from 'vitest';

import { askEmptyHintFor, askTitleFor, decideMode } from '../src/index';

describe('decideMode', () => {
  it('配了 AI 且用户没强制检索 → answer', () => {
    expect(decideMode({ forceSearch: false, hasProvider: true })).toBe('answer');
  });

  it('没配 AI → search（硬门槛）', () => {
    expect(decideMode({ forceSearch: false, hasProvider: false })).toBe('search');
  });

  it('用户强制检索 → search，即使配了 AI', () => {
    // 用户可能就想自己读原文，这是合理选择。
    expect(decideMode({ forceSearch: true, hasProvider: true })).toBe('search');
  });

  it('同时强制检索且没配 AI → 仍是 search', () => {
    expect(decideMode({ forceSearch: true, hasProvider: false })).toBe('search');
  });
});

describe('文案不许越界', () => {
  it('未配置时标题不出现「问」或「回答」', () => {
    const title = askTitleFor(false);
    expect(title).not.toContain('问');
    expect(title).not.toContain('回答');
    expect(title).toContain('查找');
  });

  it('配了 AI 时标题是「问笔记」', () => {
    expect(askTitleFor(true)).toBe('问笔记');
  });

  it('search 档空态明确说明「不是回答」', () => {
    const hint = askEmptyHintFor('search');
    expect(hint).toContain('检索');
    // 关键：不能承诺「回答」。
    expect(hint).not.toContain('回答');
  });

  it('answer 档空态才提「回答」', () => {
    expect(askEmptyHintFor('answer')).toContain('回答');
  });
});
