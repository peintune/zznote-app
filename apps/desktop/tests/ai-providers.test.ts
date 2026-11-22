/**
 * AI 服务设置页的纯逻辑（AI-14）。
 *
 * 最重要的一条是「新建服务的 id 不与已有服务重复」：此前新建草稿的 id 写死
 * `'default'`，添加第二个服务会把第一个覆盖掉。
 */

import { describe, expect, it } from 'vitest';

import {
  isCreating,
  newDraft,
  newProviderId,
  routableProviders,
} from '../src/renderer/lib/ai-providers';

const labels = { judgeLabel: 'JEV 判定', judgeModel: 'jev-1.14' };

describe('newProviderId', () => {
  it('没有冲突时用类型前缀', () => {
    expect(newProviderId('chat', [])).toBe('chat');
    expect(newProviderId('systemone', [])).toBe('jev');
  });

  it('冲突时加序号，直到不冲突', () => {
    expect(newProviderId('chat', ['chat'])).toBe('chat-2');
    expect(newProviderId('chat', ['chat', 'chat-2'])).toBe('chat-3');
    expect(newProviderId('systemone', ['jev', 'jev-2', 'jev-3'])).toBe('jev-4');
  });

  it('旧版写死的 default 与新 id 互不冲突', () => {
    // 老用户的第一个服务 id 就是 default：新建的第二个绝不能也是它。
    expect(newProviderId('chat', ['default'])).not.toBe('default');
    expect(newProviderId('systemone', ['default'])).not.toBe('default');
  });

  it('连续新建 10 个，id 两两不同', () => {
    const ids: string[] = [];
    for (let index = 0; index < 10; index += 1) ids.push(newProviderId('chat', ids));
    expect(new Set(ids).size).toBe(10);
  });
});

describe('newDraft', () => {
  it('判定服务：地址为空（不内置任何网关地址）、非流式、模型名用预设', () => {
    const draft = newDraft('systemone', [], labels);
    expect(draft.endpoint).toBe('');
    expect(draft.stream).toBe(false);
    expect(draft.model).toBe('jev-1.14');
    expect(draft.label).toBe('JEV 判定');
    expect(draft.kind).toBe('systemone');
  });

  it('判定服务的草稿里没有任何内部网关域名', () => {
    const text = JSON.stringify(newDraft('systemone', [], labels));
    expect(text).not.toMatch(/patsnap/i);
  });

  it('对话服务：保留原来的 DeepSeek 示例', () => {
    const draft = newDraft('chat', ['chat'], labels);
    expect(draft).toMatchObject({
      id: 'chat-2',
      endpoint: 'https://api.deepseek.com',
      stream: true,
      kind: 'chat',
    });
  });

  it('草稿 id 不与已有服务重复（回归：此前恒为 default）', () => {
    expect(newDraft('chat', ['default'], labels).id).not.toBe('default');
  });
});

describe('isCreating', () => {
  it('只有两个新建入口算新建', () => {
    expect(isCreating('new')).toBe(true);
    expect(isCreating('new-judge')).toBe(true);
    expect(isCreating(null)).toBe(false);
    expect(isCreating('chat')).toBe(false);
    // 恰好叫 new 的已有服务 id 不会出现：新建用 chat/jev 前缀。
    expect(isCreating('jev')).toBe(false);
  });
});

describe('routableProviders', () => {
  const providers = [
    { id: 'a', kind: 'chat' as const },
    { id: 'j', kind: 'systemone' as const },
  ];

  it('证据判定：两种都能选', () => {
    expect(routableProviders(providers, 'judge').map((item) => item.id)).toEqual(['a', 'j']);
  });

  it('补全与整理：判定服务不出现', () => {
    expect(routableProviders(providers, 'complete').map((item) => item.id)).toEqual(['a']);
    expect(routableProviders(providers, 'organize').map((item) => item.id)).toEqual(['a']);
  });
});
