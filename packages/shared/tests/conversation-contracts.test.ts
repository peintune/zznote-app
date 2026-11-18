import { describe, expect, it } from 'vitest';

import { CONVERSATION_CONTRACTS } from '../src/conversation-contracts';
import { AI_CONTRACTS } from '../src/ai-contracts';

const id = 'a1042b51-0899-4590-a849-2835f3cd9a12';
const summary = { id, title: '', updatedAt: 10, messageCount: 0 };

describe('会话 IPC 契约', () => {
  it('提问拒绝 renderer 注入历史与空白问题', () => {
    const input = AI_CONTRACTS['ai.ask'].input;
    expect(input.safeParse({ question: '问题', history: [] }).success).toBe(false);
    expect(input.safeParse({ question: ' \n ' }).success).toBe(false);
    expect(input.parse({ question: ' 问题 ', conversationId: id }).question).toBe('问题');
  });
  it('拒绝 renderer 指定笔记库或创建时自行指定 id', () => {
    for (const channel of Object.values(CONVERSATION_CONTRACTS)) {
      const input = channel.channel.endsWith('.rename') ? { id, title: '新标题' } : { id };
      expect(channel.input.safeParse({ ...input, vaultId: 'other-vault' }).success).toBe(false);
    }
    expect(CONVERSATION_CONTRACTS['ai.conversation.create'].input.safeParse({ id }).success).toBe(
      false,
    );
    expect(
      CONVERSATION_CONTRACTS['ai.conversation.get'].input.safeParse({ id: '..' }).success,
    ).toBe(false);
  });

  it('返回严格字段的会话列表数组', () => {
    const { output } = CONVERSATION_CONTRACTS['ai.conversation.list'];
    expect(output.parse([summary])).toEqual([summary]);
    expect(output.safeParse({ conversations: [summary] }).success).toBe(false);
    expect(output.safeParse([{ ...summary, vaultId: 'other-vault' }]).success).toBe(false);
  });

  it('仅接受 1–80 个字的会话标题', () => {
    const { input } = CONVERSATION_CONTRACTS['ai.conversation.rename'];
    expect(input.parse({ id, title: '  新标题  ' })).toEqual({ id, title: '新标题' });
    expect(input.safeParse({ id, title: '   ' }).success).toBe(false);
    expect(input.safeParse({ id, title: '甲'.repeat(80) }).success).toBe(true);
    expect(input.safeParse({ id, title: '甲'.repeat(81) }).success).toBe(false);
  });

  it('接受可为空的消息字段及可省略的检索轨迹，拒绝内部字段', () => {
    const { output } = CONVERSATION_CONTRACTS['ai.conversation.get'];
    const message = {
      id: 1,
      role: 'assistant',
      status: 'cancelled',
      content: '部分回答',
      scope: null,
      sources: null,
      meta: { mode: 'answer', degraded: false, rewritten: null, timings: null },
      createdAt: 10,
    };
    const detail = { id, title: '何时可用？', messages: [message] };
    expect(output.parse(detail)).toEqual(detail);
    expect(output.safeParse({ ...detail, messages: [{ ...message, meta: null }] }).success).toBe(
      true,
    );
    expect(
      output.safeParse({
        ...detail,
        messages: [{ ...message, meta: { ...message.meta, debug: 'internal data' } }],
      }).success,
    ).toBe(false);
  });
});
