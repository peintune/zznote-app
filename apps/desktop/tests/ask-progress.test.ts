/**
 * 问笔记进度事件的归并（AI-11）：界面这一层的「只认当前这一次」。
 *
 * 为什么单独测：E2E 里主进程在取消后就不再推旧事件，所以即使界面不过滤，
 * 端到端也看不出问题——两道防线会互相掩盖。这里直接对着界面那一层断言。
 */

import { describe, expect, it } from 'vitest';

import { applyAskEvent, type AskProgress } from '../src/renderer/lib/ask-progress';

const base: AskProgress = { current: 'new', streamed: '', stage: 'retrieve' };

describe('applyAskEvent', () => {
  it('实时文件仅合并当前请求，候选去重而最终选用集合会替换', () => {
    const event = {
      type: 'retrieval' as const,
      requestId: 'new',
      phase: 'candidate' as const,
      hop: 0,
      paths: ['a.md', 'a.md', 'b.md'],
      total: 2,
    };
    expect(applyAskEvent(base, { ...event, requestId: 'old' })).toBe(base);
    const first = applyAskEvent(base, event);
    expect(first.retrieval?.candidates).toEqual(['a.md', 'b.md']);
    const selected = applyAskEvent(first, { ...event, phase: 'selected', paths: ['a.md', 'b.md'] });
    const final = applyAskEvent(selected, {
      ...event,
      phase: 'selected',
      paths: ['b.md'],
      total: 1,
    });
    expect(final.retrieval?.selected).toEqual(['b.md']);
    expect(final.retrieval?.candidateCount).toBe(2);
    expect(final.retrieval?.selectedCount).toBe(1);
  });
  it('当前提问的文字事件更新累计全文', () => {
    const next = applyAskEvent(base, { type: 'text', requestId: 'new', text: '你好' });
    expect(next.streamed).toBe('你好');
  });

  it('当前提问的阶段事件更新阶段', () => {
    const next = applyAskEvent(base, { type: 'stage', requestId: 'new', stage: 'judge' });
    expect(next.stage).toBe('judge');
  });

  it('旧请求晚到的文字被丢弃：返回的是同一个对象，没有任何改动', () => {
    const state: AskProgress = { current: 'new', streamed: '新回答', stage: 'generate' };
    const next = applyAskEvent(state, { type: 'text', requestId: 'old', text: '旧回答的碎片' });
    expect(next).toBe(state);
    expect(next.streamed).toBe('新回答');
  });

  it('旧请求晚到的阶段事件同样被丢弃', () => {
    const next = applyAskEvent(base, { type: 'stage', requestId: 'old', stage: 'generate' });
    expect(next).toBe(base);
    expect(next.stage).toBe('retrieve');
  });

  it('没有进行中的提问（current 为 null）时任何事件都丢弃', () => {
    const idle: AskProgress = { current: null, streamed: '', stage: null };
    expect(applyAskEvent(idle, { type: 'text', requestId: 'x', text: 'a' })).toBe(idle);
  });

  it('不改入参（纯函数）', () => {
    const frozen = Object.freeze({ ...base });
    expect(() =>
      applyAskEvent(frozen, { type: 'text', requestId: 'new', text: 'a' }),
    ).not.toThrow();
  });
});
