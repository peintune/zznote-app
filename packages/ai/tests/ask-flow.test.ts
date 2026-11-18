/**
 * 问答管线（AI-05）。
 *
 * 核心验证三件事：证据为空时**不调模型**、证据编号与引用一一对应、
 * 降级状态要透出给界面。
 */

import { describe, expect, it } from 'vitest';

import {
  NO_EVIDENCE,
  askNotes,
  renderEvidence,
  type AskEvidence,
  type AskRetrieval,
  type CitationSource,
  type ChatMessage,
} from '../src/index';

function evidence(overrides: Partial<AskEvidence> = {}): AskEvidence {
  return {
    path: 'a.md',
    title: '甲',
    text: '甲的内容',
    score: 0.9,
    ...overrides,
  };
}

/** 假检索器。 */
function retriever(result: AskRetrieval): { retrieve: () => Promise<AskRetrieval> } {
  return { retrieve: async () => result };
}

const okRetrieval: AskRetrieval = {
  evidence: [evidence(), evidence({ path: 'b.md', title: '乙', text: '乙的内容' })],
  trace: { degraded: false, hops: [{ hop: 0, terms: [], candidates: 5, added: 2 }] },
};

describe('正常路径', () => {
  it('用独立问题检索，并在本轮问题前附上没有旧证据和引用的问答历史', async () => {
    const previous = await askNotes('检索缓存的容量怎么设置？', {
      retriever: retriever({
        evidence: [evidence({ path: 'old.md', text: '此段原文只在上一轮证据里' })],
        trace: okRetrieval.trace,
      }),
      generate: async () => '配置 cache.size[1]。',
    });
    let retrieved = '';
    let messages: ChatMessage[] = [];
    await askNotes('它的默认值呢？', {
      history: [{ question: '检索缓存的容量怎么设置？', answer: previous.answer }],
      retrievalQuestion: '检索缓存的默认容量是多少？',
      retriever: {
        retrieve: async (query) => {
          retrieved = query;
          return okRetrieval;
        },
      },
      generate: async (input) => {
        messages = input;
        return '默认值见甲篇[1]。';
      },
    });

    expect(retrieved).toBe('检索缓存的默认容量是多少？');
    expect(messages.map(({ role }) => role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(messages[1]?.content).toBe('检索缓存的容量怎么设置？');
    expect(messages[2]?.content).toBe('配置 cache.size。');
    expect(messages[3]?.content).toContain('它的默认值呢？');
    expect(messages[3]?.content).toContain('[1] (a.md) 甲的内容');
    expect(messages.map(({ content }) => content).join('\n')).not.toMatch(
      /old\.md|此段原文只在上一轮证据里/,
    );
    expect(messages[3]?.content).not.toContain(retrieved);
  });

  it('把证据渲染进 Prompt 并返回引用源', async () => {
    let messages: ChatMessage[] = [];
    const result = await askNotes('缓存策略是什么？', {
      retriever: retriever(okRetrieval),
      generate: async (input) => {
        messages = input;
        return '缓存策略决定命中率[1]，乙篇有补充[2]。';
      },
    });

    expect(result.answer).toContain('[1]');
    expect(result.sources).toHaveLength(2);
    expect(result.sources[0]).toMatchObject({ index: 1, path: 'a.md' });
    expect(result.noEvidence).toBe(false);

    // 证据文本进了 user 消息，且带编号与路径。
    const user = messages.find((message) => message.role === 'user')!;
    expect(user.content).toContain('[1] (a.md)');
    expect(user.content).toContain('[2] (b.md)');
    expect(user.content).toContain('缓存策略是什么？');
  });

  it('系统提示含「只根据证据」与固定空态措辞', async () => {
    let messages: ChatMessage[] = [];
    await askNotes('问题', {
      retriever: retriever(okRetrieval),
      generate: async (input) => {
        messages = input;
        return '答案[1]。';
      },
    });
    const system = messages.find((message) => message.role === 'system')!;
    expect(system.content).toContain('只根据提供的证据');
    expect(system.content).toContain(NO_EVIDENCE);
    expect(system.content).toContain('[编号]');
  });

  it('maxEvidence 截断', async () => {
    const many: AskRetrieval = {
      evidence: Array.from({ length: 20 }, (_, index) =>
        evidence({ path: `n${index}.md`, title: `篇${index}` }),
      ),
      trace: okRetrieval.trace,
    };
    const result = await askNotes('问题', {
      retriever: retriever(many),
      generate: async () => '答案[1]。',
      maxEvidence: 3,
    });
    expect(result.sources).toHaveLength(3);
  });
});

describe('证据不足', () => {
  it('没有本轮证据时，即使历史有答案也直接返回固定措辞', async () => {
    let called = false;
    const result = await askNotes('问题', {
      history: [{ question: '上一个问题', answer: '旧答案[1]。' }],
      retriever: retriever({ evidence: [], trace: okRetrieval.trace }),
      generate: async () => {
        called = true;
        return '编造的回答';
      },
    });
    // 关键：不让模型「自由发挥」。
    expect(called).toBe(false);
    expect(result.answer).toBe(NO_EVIDENCE);
    expect(result.noEvidence).toBe(true);
    expect(result.sources).toEqual([]);
  });

  it('模型自己说没有相关内容时也归一成固定措辞', async () => {
    const result = await askNotes('问题', {
      retriever: retriever(okRetrieval),
      // 模型可能加个前缀，用 includes 判断。
      generate: async () => `很抱歉，${NO_EVIDENCE}`,
    });
    expect(result.answer).toBe(NO_EVIDENCE);
    expect(result.noEvidence).toBe(true);
    // 没有证据就不该给引用源，否则界面会显示「0 条出处」的奇怪状态。
    expect(result.sources).toEqual([]);
  });

  it('空回答当作没有证据', async () => {
    const result = await askNotes('问题', {
      retriever: retriever(okRetrieval),
      generate: async () => '   ',
    });
    expect(result.noEvidence).toBe(true);
  });

  it('空问题不发请求', async () => {
    let called = false;
    const result = await askNotes('   ', {
      retriever: retriever(okRetrieval),
      generate: async () => {
        called = true;
        return 'x';
      },
    });
    expect(called).toBe(false);
    expect(result.noEvidence).toBe(true);
  });
});

describe('降级状态', () => {
  it('检索降级时透出 degraded', async () => {
    const result = await askNotes('问题', {
      retriever: retriever({
        evidence: [evidence()],
        trace: { degraded: true, hops: [] },
      }),
      generate: async () => '答案[1]。',
    });
    expect(result.degraded).toBe(true);
  });

  it('正常检索时 degraded 为 false', async () => {
    const result = await askNotes('问题', {
      retriever: retriever(okRetrieval),
      generate: async () => '答案[1]。',
    });
    expect(result.degraded).toBe(false);
  });

  it('trace 原样透出（界面要展示检索过程）', async () => {
    const result = await askNotes('问题', {
      retriever: retriever(okRetrieval),
      generate: async () => '答案[1]。',
    });
    expect(result.trace.hops).toHaveLength(1);
    expect(result.trace.hops[0]).toMatchObject({ hop: 0, candidates: 5, added: 2 });
  });
});

describe('证据渲染', () => {
  it('编号 + 路径 + 内容', () => {
    const sources: CitationSource[] = [
      { index: 1, path: 'a.md', title: '甲', line: 0, snippet: '' },
      { index: 2, path: 'b.md', title: '乙', line: 0, snippet: '' },
    ];
    const text = renderEvidence(
      [evidence(), evidence({ path: 'b.md', text: '乙的内容' })],
      sources,
      100,
    );
    expect(text).toBe('[1] (a.md) 甲的内容\n\n[2] (b.md) 乙的内容');
  });

  it('超长内容被截断', () => {
    const sources: CitationSource[] = [
      { index: 1, path: 'a.md', title: '甲', line: 0, snippet: '' },
    ];
    const text = renderEvidence([evidence({ text: 'x'.repeat(200) })], sources, 50);
    expect(text.length).toBeLessThan(80);
    expect(text.endsWith('…')).toBe(true);
  });

  it('压掉多余空白（证据常含换行与缩进）', () => {
    const sources: CitationSource[] = [
      { index: 1, path: 'a.md', title: '甲', line: 0, snippet: '' },
    ];
    const text = renderEvidence([evidence({ text: '第一行\n\n  第二行' })], sources, 100);
    expect(text).toBe('[1] (a.md) 第一行 第二行');
  });
});
