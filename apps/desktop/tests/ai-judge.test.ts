/**
 * AI 判定器（AI-10）。
 *
 * 用注入的 `generate` 代替真实模型，断言的是**接线契约**：
 * 送给模型的消息里有什么、模型的输出怎么映射回候选、失败时走哪条路。
 * 判定本身判得准不准，属于 RET-03 用真实模型评测的范围。
 *
 * 最后一组用真实索引 + `DeepRetriever`，验证「已选证据与 missing 真的到了
 * 第 2 跳的提示词里」——这是上一版内联判定器缺的东西，单测孤立地测每一层测不出。
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VaultIndexer, segmentTerms } from '@zznote/index';
import { DeepRetriever, type Evidence, type JudgeInput } from '@zznote/retrieval';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChatMessage } from '@zznote/ai';

import { createAiJudge, type JudgeGenerate } from '../src/main/retrieval/ai-judge';

/** 造一条证据。 */
function evidence(id: string, text: string, extra: Partial<Evidence> = {}): Evidence {
  return {
    id,
    path: `${id}.md`,
    title: id,
    chunkId: Number(id.replace(/\D/g, '')) || 0,
    headingPath: '',
    text,
    bm25: -1,
    score: null,
    role: null,
    hop: 0,
    firstRank: 0,
    ...extra,
  };
}

function input(overrides: Partial<JudgeInput> = {}): JudgeInput {
  return {
    question: '霜见协议握手为什么超时？',
    context: [],
    candidates: [evidence('c1', '冰线超时默认 30 秒'), evidence('c2', '做饭用的汤勺')],
    missing: '',
    ...overrides,
  };
}

/** 记录每次调用的消息，并按脚本依次返回。 */
function scripted(replies: (string | Error)[]): {
  generate: JudgeGenerate;
  calls: { messages: ChatMessage[]; requestOptions: Record<string, unknown> }[];
} {
  const calls: { messages: ChatMessage[]; requestOptions: Record<string, unknown> }[] = [];
  const generate: JudgeGenerate = async (messages, options) => {
    calls.push({ messages, requestOptions: options.requestOptions });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!;
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { generate, calls };
}

const GOOD = JSON.stringify({
  items: [
    { id: 1, score: 0.9, role: 'answer' },
    { id: 2, score: 0.05, role: 'irrelevant' },
  ],
  sufficient: true,
  missing: '',
});

describe('送给模型的内容', () => {
  it('已选证据与上一轮 missing 都进了提示词', async () => {
    const { generate, calls } = scripted([GOOD]);
    const judge = createAiJudge({ generate });

    await judge(
      input({
        context: [evidence('ctx1', '寒潮握手依赖冰线', { path: '协议.md' })],
        missing: '冰线超时的默认值',
      }),
    );

    const prompt = calls[0]!.messages.map((message) => message.content).join('\n');
    // 上一版内联判定器没传这两样，多跳判定因此看不到已选证据。
    expect(prompt).toContain('寒潮握手依赖冰线');
    expect(prompt).toContain('协议.md');
    expect(prompt).toContain('冰线超时的默认值');
  });

  it('没有已选证据与 missing 时写「（无）」而不是留空', async () => {
    const { generate, calls } = scripted([GOOD]);
    await createAiJudge({ generate })(input());

    const user = calls[0]!.messages.find((message) => message.role === 'user')!.content;
    expect(user).toContain('（无）');
  });

  it('已选证据用「已选n」、候选用 [n]，两处编号不混用', async () => {
    const { generate, calls } = scripted([GOOD]);
    await createAiJudge({ generate })(
      input({ context: [evidence('ctx1', '已选内容甲'), evidence('ctx2', '已选内容乙')] }),
    );

    const user = calls[0]!.messages.find((message) => message.role === 'user')!.content;
    expect(user).toContain('已选1');
    expect(user).toContain('已选2');
    expect(user).toContain('[1]');
    expect(user).toContain('[2]');
    // `[n]` 只属于候选：已选证据那一段里不能出现。
    const contextBlock = user.slice(user.indexOf('已选证据'), user.indexOf('候选段落'));
    expect(contextBlock).not.toMatch(/\[\d+\]/);
  });

  it('temperature 固定为 0', async () => {
    const { generate, calls } = scripted([GOOD]);
    await createAiJudge({ generate })(input());
    expect(calls[0]!.requestOptions.temperature).toBe(0);
  });

  it('候选按 candidateChars 截断，按字符而不是 UTF-16 单元（不切坏 emoji）', async () => {
    const { generate, calls } = scripted([GOOD]);
    const long = '😀'.repeat(50);
    await createAiJudge({ generate, candidateChars: 10 })(
      input({ candidates: [evidence('c1', long)] }),
    );
    const user = calls[0]!.messages.find((message) => message.role === 'user')!.content;
    expect(user).toContain('😀'.repeat(10) + '…');
    expect(user).not.toContain('😀'.repeat(11));
  });
});

describe('解析模型输出', () => {
  it('把编号映射回候选 id，并归一分数与角色', async () => {
    const reply = JSON.stringify({
      items: [
        { id: 1, score: 1.7, role: 'ANSWER' },
        { id: 2, score: -3, role: 'relevent' },
      ],
      sufficient: false,
      missing: '还缺默认值',
    });
    const out = await createAiJudge({ generate: scripted([reply]).generate })(input());

    expect(out.items).toEqual([
      { id: 'c1', score: 1, role: 'answer' },
      { id: 'c2', score: 0, role: 'irrelevant' },
    ]);
    expect(out.sufficient).toBe(false);
    expect(out.missing).toBe('还缺默认值');
  });

  it('模型回传了不在本批范围内的编号时丢掉它', async () => {
    const reply = JSON.stringify({
      items: [
        { id: 1, score: 0.8, role: 'answer' },
        { id: 99, score: 0.9, role: 'answer' },
      ],
      sufficient: true,
    });
    const out = await createAiJudge({ generate: scripted([reply]).generate })(input());
    expect(out.items.map((item) => item.id)).toEqual(['c1']);
  });

  it('数字写成字符串也能接受（"id": "1"）', async () => {
    const reply = JSON.stringify({
      items: [{ id: '1', score: '0.7', role: 'answer' }],
      sufficient: true,
    });
    const out = await createAiJudge({ generate: scripted([reply]).generate })(input());
    expect(out.items).toEqual([{ id: 'c1', score: 0.7, role: 'answer' }]);
  });

  it('带 Markdown 围栏与前后废话的输出照样能解析', async () => {
    const reply = `好的，结果如下：\n\`\`\`json\n${GOOD}\n\`\`\`\n以上。`;
    const { generate, calls } = scripted([reply]);
    const out = await createAiJudge({ generate })(input());
    expect(out.items).toHaveLength(2);
    // 一次就成功，不该白白重试。
    expect(calls).toHaveLength(1);
  });
});

describe('解析失败的处理', () => {
  it('第一次不是 JSON，重试一次并在 system 里追加约束', async () => {
    const { generate, calls } = scripted(['我觉得第一个更相关。', GOOD]);
    const out = await createAiJudge({ generate })(input());

    expect(calls).toHaveLength(2);
    const retrySystem = calls[1]!.messages.find((message) => message.role === 'system')!.content;
    expect(retrySystem).toContain('请只输出 JSON');
    // 第一次的 system 不含这句：只在重试时追加。
    const firstSystem = calls[0]!.messages.find((message) => message.role === 'system')!.content;
    expect(firstSystem).not.toContain('请只输出 JSON，不要任何其他文字');
    expect(out.items[0]).toEqual({ id: 'c1', score: 0.9, role: 'answer' });
  });

  it('items 为空数组按失败处理（走重试）', async () => {
    const empty = JSON.stringify({ items: [], sufficient: true });
    const { generate, calls } = scripted([empty, GOOD]);
    const out = await createAiJudge({ generate })(input());
    expect(calls).toHaveLength(2);
    expect(out.items).toHaveLength(2);
  });

  it('两次都解析不出就抛错，不返回「全部相关」', async () => {
    const { generate, calls } = scripted(['不是 JSON', '还是不是']);
    await expect(createAiJudge({ generate })(input())).rejects.toThrow('可解析的 JSON');
    expect(calls).toHaveLength(2);
  });

  it('缺必需字段（没有 sufficient）按失败处理', async () => {
    const bad = JSON.stringify({ items: [{ id: 1, score: 0.9, role: 'answer' }] });
    const { generate } = scripted([bad, bad]);
    await expect(createAiJudge({ generate })(input())).rejects.toThrow();
  });
});

describe('服务不可用时的熔断', () => {
  it('generate 失败后，同一实例的后续调用直接抛同一个错误，不再请求', async () => {
    const failure = new Error('无法连接 AI 服务');
    const { generate, calls } = scripted([failure]);
    const judge = createAiJudge({ generate });

    await expect(judge(input())).rejects.toBe(failure);
    await expect(judge(input())).rejects.toBe(failure);
    await expect(judge(input())).rejects.toBe(failure);
    // 只有第一次真的发了请求：后两次不必再各等一轮超时。
    expect(calls).toHaveLength(1);
  });

  it('熔断挂在实例上：新实例（下一次提问）不受上一次故障影响', async () => {
    const failing = createAiJudge({ generate: scripted([new Error('挂了')]).generate });
    await expect(failing(input())).rejects.toThrow('挂了');

    const fresh = createAiJudge({ generate: scripted([GOOD]).generate });
    await expect(fresh(input())).resolves.toBeDefined();
  });

  it('输出解析失败不触发熔断（那是模型的偶发问题）', async () => {
    const { generate, calls } = scripted(['坏的', '还是坏的', GOOD]);
    const judge = createAiJudge({ generate });

    await expect(judge(input())).rejects.toThrow('可解析的 JSON');
    // 下一批仍然会真的去请求。
    await expect(judge(input())).resolves.toBeDefined();
    expect(calls).toHaveLength(3);
  });

  it('重试那一次 generate 失败也会熔断', async () => {
    const failure = new Error('第二次请求失败');
    const { generate, calls } = scripted(['不是 JSON', failure]);
    const judge = createAiJudge({ generate });

    await expect(judge(input())).rejects.toBe(failure);
    await expect(judge(input())).rejects.toBe(failure);
    expect(calls).toHaveLength(2);
  });
});

describe('接进 DeepRetriever', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function makeVault(notes: Record<string, string>): Promise<VaultIndexer> {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zz-judge-'));
    roots.push(root);
    for (const [relPath, content] of Object.entries(notes)) {
      const file = path.join(root, relPath);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content, 'utf8');
    }
    const indexer = new VaultIndexer({ vaultRoot: root });
    await indexer.reindexAll();
    return indexer;
  }

  const segmenter = { segment: segmentTerms, stopwords: new Set<string>() };

  it('第 2 跳的判定提示词里带着第 1 跳选中的证据', async () => {
    const indexer = await makeVault({
      '协议.md': '# 握手\n\n霜见协议的握手依赖冰线装置控制超时。',
      // 这篇只含桥接段里的词「装置」，不含问题里的任何词：第 0 跳检不到，
      // 必须靠第 1 跳从桥接段提取的扩展词才能找到。
      // （分词器把「冰线」切成单字，所以不能拿它当扩展词。）
      '冰线.md': '# 冰线\n\n该装置默认三十秒后触发寒潮重置。',
      '无关一.md': '# 做饭\n\n今天煮了一锅汤。',
      '无关二.md': '# 天气\n\n明天有雨。',
      '无关三.md': '# 运动\n\n每周跑步三次。',
    });

    const prompts: string[] = [];
    let call = 0;
    const generate: JudgeGenerate = async (messages) => {
      call += 1;
      prompts.push(messages.map((message) => message.content).join('\n'));
      // 第 1 次：把候选里出现「握手」的当作桥接段；之后一律给低分。
      const user = messages.find((message) => message.role === 'user')!.content;
      const candidateBlock = user.slice(user.indexOf('候选段落'));
      const lines = candidateBlock.split(/\n\n(?=\[\d+\])/);
      const items = lines.map((line, index) => {
        const bridge = call === 1 && line.includes('握手');
        return {
          id: index + 1,
          score: bridge ? 0.9 : 0.05,
          role: bridge ? 'bridge' : 'irrelevant',
        };
      });
      return JSON.stringify({ items, sufficient: false, missing: '冰线默认多少秒' });
    };

    const deep = new DeepRetriever(indexer, createAiJudge({ generate }), segmenter);
    const result = await deep.retrieve('霜见协议握手为什么超时', {
      budget: { maxHops: 2, maxJudge: 4, hop0Candidates: 6, maxCandidatesPerHop: 6 },
      ablations: { graphExpansion: false, finalRescore: false },
    });

    expect(result.trace.degraded).toBe(false);
    expect(prompts.length).toBeGreaterThanOrEqual(2);
    // 第 1 次判定时还没有已选证据。
    expect(prompts[0]).toContain('已选证据：\n（无）');
    // 第 2 次判定带着第 1 跳选中的桥接段与 missing。
    expect(prompts[1]).toContain('已选1');
    expect(prompts[1]).toContain('霜见协议的握手依赖冰线装置');
    expect(prompts[1]).toContain('冰线默认多少秒');
  });

  it('判定服务不可用时检索降级并标记 degraded，而不是当作正常结果', async () => {
    const indexer = await makeVault({
      'a.md': '# 缓存\n\n缓存策略决定命中率。',
      'b.md': '# 索引\n\n索引分片与倒排结构。',
    });
    const { generate, calls } = scripted([new Error('无法连接 AI 服务')]);
    const deep = new DeepRetriever(indexer, createAiJudge({ generate }), segmenter);

    const result = await deep.retrieve('缓存策略', {
      budget: { maxHops: 2, maxJudge: 4, hop0Candidates: 6, maxCandidatesPerHop: 6 },
    });

    // 这是上一版内联判定器没做到的：它把失败伪装成「全部相关」，
    // 用户看不到降级提示，还以为拿到的是判定过的结果。
    expect(result.trace.degraded).toBe(true);
    expect(result.evidence.length).toBeGreaterThan(0);
    // 熔断生效：整次检索里只真正请求了一次。
    expect(calls).toHaveLength(1);
  });
});
