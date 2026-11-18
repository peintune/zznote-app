import { describe, expect, it, vi } from 'vitest';

import {
  prepareAskHistory,
  rewriteAskQuestion,
  shouldRewriteQuestion,
  type AskHistoryTurn,
  type ChatMessage,
} from '../src/index';

const history: AskHistoryTurn[] = [
  { question: '数据库在哪里？', answer: '在工作目录里。[1]' },
  { question: '检索缓存有哪些参数？', answer: '缓存有一个容量参数。[2]' },
  { question: '检索缓存的容量怎么设置？', answer: '用 cache.size。[3]' },
];

describe('问答历史', () => {
  it('按时间顺序保留最近 6 轮的问答对', () => {
    const turns = Array.from({ length: 8 }, (_, index) => ({
      question: `问题 ${index + 1}`,
      answer: `回答 ${index + 1}`,
    }));
    const messages = prepareAskHistory(turns);

    expect(messages).toHaveLength(12);
    expect(messages.slice(0, 2)).toEqual([
      { role: 'user', content: '问题 3' },
      { role: 'assistant', content: '回答 3' },
    ]);
    expect(messages.slice(-2)).toEqual([
      { role: 'user', content: '问题 8' },
      { role: 'assistant', content: '回答 8' },
    ]);
  });

  it('先去掉答案中的旧数字引用，再按 800 字截断', () => {
    const messages = prepareAskHistory([
      { question: '配置文件怎么写？', answer: '看[示例]。[1][2,3][4–6][7、8]' },
      { question: '可以用表情吗？', answer: `[9]${'字'.repeat(799)}😀内容被截断` },
    ]);

    expect(messages[1]?.content).toBe('看[示例]。');
    expect(messages[3]?.content).toBe(`${'字'.repeat(799)}😀`);
  });

  it('总量达到 8000 字时保留最近的完整问答对', () => {
    const turns = Array.from({ length: 5 }, (_, index) => ({
      question: `${index}${'问'.repeat(1199)}`,
      answer: `${index}${'答'.repeat(799)}`,
    }));
    const messages = prepareAskHistory(turns);

    expect(messages.map((message) => message.content[0])).toEqual([
      '1',
      '1',
      '2',
      '2',
      '3',
      '3',
      '4',
      '4',
    ]);
    expect(messages.reduce((length, message) => length + message.content.length, 0)).toBe(8000);
  });
});

describe('追问改写触发条件', () => {
  it('首轮问题、空问题和完整的长问题不触发', () => {
    expect(shouldRewriteQuestion('缓存大小？', [])).toBe(false);
    expect(shouldRewriteQuestion('  ', history)).toBe(false);
    expect(
      shouldRewriteQuestion('数据库中的日志保留上限与自动清理任务分别如何配置？', history),
    ).toBe(false);
  });

  it('20 字以内的问题和包含指代词的长问题会触发', () => {
    expect(shouldRewriteQuestion('字'.repeat(20), history)).toBe(true);
    expect(shouldRewriteQuestion('字'.repeat(21), history)).toBe(false);
    expect(
      shouldRewriteQuestion('那它的默认容量配置在不同部署环境里会发生什么变化？', history),
    ).toBe(true);
  });
});

describe('追问改写', () => {
  it('首轮直接返回 null，无需调用生成服务', async () => {
    let calls = 0;
    const result = await rewriteAskQuestion('容量？', {
      history: [],
      generate: async () => {
        calls += 1;
        return '检索缓存的默认容量？';
      },
    });

    expect(calls).toBe(0);
    expect(result).toBeNull();
  });

  it('只发送最近 2 轮历史，并取生成的独立问题', async () => {
    let sent: ChatMessage[] = [];
    const result = await rewriteAskQuestion('那它的默认值呢？', {
      history,
      generate: async (messages) => {
        sent = messages;
        return ' 检索缓存的默认容量是多少？\n';
      },
    });

    expect(sent[0]?.role).toBe('system');
    expect(sent.slice(1, -1)).toEqual([
      { role: 'user', content: '检索缓存有哪些参数？' },
      { role: 'assistant', content: '缓存有一个容量参数。' },
      { role: 'user', content: '检索缓存的容量怎么设置？' },
      { role: 'assistant', content: '用 cache.size。' },
    ]);
    expect(sent.at(-1)).toMatchObject({
      role: 'user',
      content: expect.stringContaining('那它的默认值呢？'),
    });
    expect(result).toBe('检索缓存的默认容量是多少？');
  });

  it.each(['   ', '第一行\n第二行', '问'.repeat(201)])(
    '无效输出 %j 用确定性拼接兜底',
    async (answer) => {
      await expect(
        rewriteAskQuestion(' 默认值？ ', { history, generate: async () => answer }),
      ).resolves.toBe('检索缓存的容量怎么设置？ 默认值？');
    },
  );

  it('生成失败也能回退到拼接后的检索词', async () => {
    const result = await rewriteAskQuestion('默认值？', {
      history,
      generate: async () => {
        throw new Error('service unavailable');
      },
    });

    expect(result).toBe('检索缓存的容量怎么设置？ 默认值？');
  });

  it('服务忽略取消信号也能在 8 秒时回退', async () => {
    vi.useFakeTimers();
    try {
      let providerSignal: AbortSignal | undefined;
      const result = rewriteAskQuestion('默认值？', {
        history,
        generate: (_messages, signal) => {
          providerSignal = signal;
          return new Promise(() => {});
        },
      });
      let settled = false;
      void result.then(() => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(7999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(providerSignal?.aborted).toBe(true);
      await expect(result).resolves.toBe('检索缓存的容量怎么设置？ 默认值？');
    } finally {
      vi.useRealTimers();
    }
  });

  it('用户取消立即中止生成并传播原始原因', async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled');
    let providerSignal: AbortSignal | undefined;
    const result = rewriteAskQuestion('默认值？', {
      history,
      signal: controller.signal,
      generate: (_messages, signal) => {
        providerSignal = signal;
        return new Promise(() => {});
      },
    });
    await Promise.resolve();
    controller.abort(reason);

    await expect(result).rejects.toBe(reason);
    expect(providerSignal?.reason).toBe(reason);
  });
});
