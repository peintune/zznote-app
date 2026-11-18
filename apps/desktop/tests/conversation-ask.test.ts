import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';
import { afterEach, expect, it } from 'vitest';

import { ConversationAsks } from '../src/main/conversation-ask';
import { openConversationStore, type ConversationStore } from '../src/main/conversations/store';
import type { AskOutcome } from '../src/main/ask-service';

const roots: string[] = [];
const stores: ConversationStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-conversation-ask-'));
  roots.push(root);
  const store = openConversationStore(path.join(root, 'history.sqlite'));
  stores.push(store);
  const id = store.create('vault-a');
  return { store, id, asks: new ConversationAsks(store) };
}
const outcome = (): AskOutcome => ({
  mode: 'answer',
  answer: '生成结果[1]',
  sources: [],
  trace: { degraded: false, hops: [] },
  degraded: false,
  rewritten: null,
  timings: { totalMs: 0, retrieveMs: 0, judgeCalls: 0, judgeMs: 0, generateMs: 0, firstTokenMs: 0 },
});

it('成功记录成对消息，下一次只从存储取历史', async () => {
  const { asks, store, id } = fixture();
  const result = await asks.run(
    'vault-a',
    id,
    '原问题',
    { includeCode: false },
    'answer',
    async (history) => {
      expect(history).toEqual([]);
      return outcome();
    },
  );
  expect(result.conversationId).toBe(id);
  const saved = store.get('vault-a', id);
  expect(saved.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
  expect(saved.messages[1]?.id).toBe(result.messageId);
  await asks.run('vault-a', id, '追问', null, 'answer', async (history) => {
    expect(history).toEqual([{ question: '原问题', answer: '生成结果[1]' }]);
    return outcome();
  });
});

it('取消保存已流出的部分，失败保存空回答，两者都不进入下一轮历史', async () => {
  const { asks, store, id } = fixture();
  await expect(
    asks.run('vault-a', id, '取消的问题', null, 'answer', async (_history, onText) => {
      onText('部分输出');
      throw new ZzError(ZZ_ERROR_CODES.ZZ_AI_CANCELLED, '已取消');
    }),
  ).rejects.toMatchObject({ code: ZZ_ERROR_CODES.ZZ_AI_CANCELLED });
  await expect(
    asks.run('vault-a', id, '失败的问题', null, 'answer', async () => {
      throw new Error('provider failed');
    }),
  ).rejects.toThrow('provider failed');
  const messages = store.get('vault-a', id).messages;
  expect(messages[1]).toMatchObject({ status: 'cancelled', content: '部分输出' });
  expect(messages[3]).toMatchObject({ status: 'failed', content: '' });
  expect(store.history('vault-a', id)).toEqual([]);
});

it('同一会话并发与进行中的重命名/删除/清空被拒绝，结束后解锁', async () => {
  const { asks, id } = fixture();
  let resolve!: (value: AskOutcome) => void;
  const pending = asks.run(
    'vault-a',
    id,
    '正在回答',
    null,
    'answer',
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await expect(
    asks.run('vault-a', id, '重复', null, 'answer', async () => outcome()),
  ).rejects.toMatchObject({ code: ZZ_ERROR_CODES.ZZ_CONVERSATION_BUSY });
  expect(() => asks.rename('vault-a', id, '新标题')).toThrow();
  expect(() => asks.delete('vault-a', id)).toThrow();
  expect(() => asks.clear('vault-a')).toThrow();
  resolve(outcome());
  await pending;
  asks.rename('vault-a', id, '新标题');
  expect(asks.clear('vault-a')).toBe(1);
});

it('其他笔记库不能拿会话执行提问，也不会执行回调或写入', async () => {
  const { asks, store, id } = fixture();
  let called = false;
  await expect(
    asks.run('vault-b', id, '越库', null, 'answer', async () => {
      called = true;
      return outcome();
    }),
  ).rejects.toThrow();
  expect(called).toBe(false);
  expect(store.get('vault-a', id).messages).toEqual([]);
});

it('空白问题在开始会话事务前被拒绝', async () => {
  const { asks, store, id } = fixture();
  await expect(
    asks.run('vault-a', id, '  \n ', null, 'search', async () => outcome()),
  ).rejects.toThrow();
  expect(store.get('vault-a', id).messages).toEqual([]);
});
