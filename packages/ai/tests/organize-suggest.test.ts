/**
 * 标签建议 / 摘要 / 归档（AI-06）。
 *
 * 这三项都依赖 LLM，但**关键逻辑不在 LLM 上，而在「怎么处理模型输出」**：
 * - 标签要归一到已有标签（否则标签体系越用越碎）；
 * - 摘要要跳过短笔记（否则纯浪费 token）；
 * - 归档目录必须校验在给定清单内（否则模型编一个不存在的目录）。
 *
 * 所以测试用一个「返回固定文本」的假 generate，把处理逻辑测透。
 */

import { describe, expect, it } from 'vitest';

import {
  SUMMARY_MIN_CHARS,
  countChars,
  routeInbox,
  suggestTags,
  summarizeNote,
  type ChatMessage,
} from '../src/index';

/** 假 generate：返回预设文本。 */
function fakeGenerate(text: string): (messages: ChatMessage[]) => Promise<string> {
  return async () => text;
}

/** 假 buildMessages：把变量拼进一条消息（只关心渲染结果，不关心格式）。 */
function fakeBuild(values: Record<string, string>): ChatMessage[] {
  return [{ role: 'user', content: JSON.stringify(values) }];
}

describe('标签建议', () => {
  it('复用已有标签（大小写与 # 归一）', async () => {
    const tags = await suggestTags(
      { title: '缓存策略', note: '正文' },
      {
        existing: ['技术', '笔记'],
        generate: fakeGenerate('{"tags":["#技术","笔记"]}'),
        buildMessages: fakeBuild,
      },
    );
    expect(tags).toEqual([
      { value: '技术', reason: '复用已有标签', origin: 'existing' },
      { value: '笔记', reason: '复用已有标签', origin: 'existing' },
    ]);
  });

  it('新标签标为 new', async () => {
    const tags = await suggestTags(
      { title: '缓存策略', note: '正文' },
      { existing: ['技术'], generate: fakeGenerate('{"tags":["缓存"]}'), buildMessages: fakeBuild },
    );
    expect(tags[0]).toMatchObject({ value: '缓存', origin: 'new' });
  });

  it('去重（模型常把同一标签写两遍）', async () => {
    const tags = await suggestTags(
      { title: 't', note: 'n' },
      {
        existing: [],
        generate: fakeGenerate('{"tags":["缓存","缓存","#缓存"]}'),
        buildMessages: fakeBuild,
      },
    );
    expect(tags).toHaveLength(1);
  });

  it('limit 生效', async () => {
    const tags = await suggestTags(
      { title: 't', note: 'n' },
      {
        existing: [],
        generate: fakeGenerate('{"tags":["a1","a2","a3","a4"]}'),
        buildMessages: fakeBuild,
        limit: 2,
      },
    );
    expect(tags).toHaveLength(2);
  });

  it('输出不是合法 JSON 时返回空（不猜）', async () => {
    const tags = await suggestTags(
      { title: 't', note: 'n' },
      {
        existing: [],
        generate: fakeGenerate('我觉得应该打「技术」这个标签'),
        buildMessages: fakeBuild,
      },
    );
    // 自由文本里没法可靠抽取，宁可少给。
    expect(tags).toEqual([]);
  });

  it('形状不对（tags 不是数组）时返回空', async () => {
    const tags = await suggestTags(
      { title: 't', note: 'n' },
      { existing: [], generate: fakeGenerate('{"tags":"技术"}'), buildMessages: fakeBuild },
    );
    expect(tags).toEqual([]);
  });

  it('带围栏的 JSON 也能解析', async () => {
    const tags = await suggestTags(
      { title: 't', note: 'n' },
      {
        existing: [],
        generate: fakeGenerate('```json\n{"tags":["缓存"]}\n```'),
        buildMessages: fakeBuild,
      },
    );
    expect(tags).toHaveLength(1);
  });
});

describe('摘要', () => {
  const longNote = 'x'.repeat(SUMMARY_MIN_CHARS + 100);

  it('短笔记直接返回 null（不调模型）', async () => {
    let called = false;
    const result = await summarizeNote(
      { title: 't', note: 'short' },
      {
        generate: async () => {
          called = true;
          return '摘要内容';
        },
        buildMessages: fakeBuild,
      },
    );
    expect(result).toBeNull();
    // 关键：不该白白花一次调用。
    expect(called).toBe(false);
  });

  it('长笔记生成摘要', async () => {
    const result = await summarizeNote(
      { title: 't', note: longNote },
      { generate: fakeGenerate('这是摘要。'), buildMessages: fakeBuild },
    );
    expect(result).toBe('这是摘要。');
  });

  it('去掉「摘要：」前缀与包裹的引号', async () => {
    const result = await summarizeNote(
      { title: 't', note: longNote },
      { generate: fakeGenerate('摘要：「这是摘要。」'), buildMessages: fakeBuild },
    );
    expect(result).toBe('这是摘要。');
  });

  it('模型说「没找到相关内容」时返回 null', async () => {
    const result = await summarizeNote(
      { title: 't', note: longNote },
      { generate: fakeGenerate('笔记里没有找到相关内容。'), buildMessages: fakeBuild },
    );
    expect(result).toBeNull();
  });

  it('空输出返回 null', async () => {
    const result = await summarizeNote(
      { title: 't', note: longNote },
      { generate: fakeGenerate('   '), buildMessages: fakeBuild },
    );
    expect(result).toBeNull();
  });

  it('超长摘要被截断', async () => {
    const result = await summarizeNote(
      { title: 't', note: longNote },
      { generate: fakeGenerate('字'.repeat(500)), buildMessages: fakeBuild },
    );
    expect(result!.length).toBeLessThanOrEqual(300);
  });

  it('按字符数判断长度（不按 UTF-16 单元）', () => {
    // emoji 在 JS 里长度是 2，按 length 判断会把 800 个 emoji 当成 1600 字。
    expect(countChars('😀')).toBe(1);
    expect('😀'.length).toBe(2);
  });
});

describe('收集箱归档', () => {
  const entries = [
    { id: '1', text: '想研究一下向量检索' },
    { id: '2', text: '周会要点' },
  ];

  it('合法建议被采纳', async () => {
    const result = await routeInbox(entries, {
      folders: ['工作/项目', '研究/检索'],
      tags: ['技术'],
      generate: fakeGenerate(
        '{"items":[{"id":"1","target":"研究/检索","tags":["技术"],"reason":"主题相关"},{"id":"2","target":"工作/项目","tags":[],"reason":"会议记录"}]}',
      ),
      buildMessages: fakeBuild,
    });
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ id: '1', target: '研究/检索', tags: ['技术'] });
  });

  it('目录不在清单里时退回「留在收集箱」', async () => {
    // 模型很爱编一个看起来合理但不存在的目录。
    const result = await routeInbox(entries.slice(0, 1), {
      folders: ['工作/项目'],
      tags: [],
      generate: fakeGenerate(
        '{"items":[{"id":"1","target":"工作/项目/2026","tags":[],"reason":"x"}]}',
      ),
      buildMessages: fakeBuild,
    });
    expect(result[0]!.target).toBe('');
  });

  it('未知 id 被丢弃', async () => {
    const result = await routeInbox(entries, {
      folders: ['工作'],
      tags: [],
      generate: fakeGenerate('{"items":[{"id":"999","target":"工作","tags":[],"reason":"x"}]}'),
      buildMessages: fakeBuild,
    });
    expect(result).toEqual([]);
  });

  it('标签归一到已有标签', async () => {
    const result = await routeInbox(entries.slice(0, 1), {
      folders: ['研究'],
      tags: ['技术'],
      generate: fakeGenerate(
        '{"items":[{"id":"1","target":"研究","tags":["#技术"],"reason":"x"}]}',
      ),
      buildMessages: fakeBuild,
    });
    expect(result[0]!.tags).toEqual(['技术']);
  });

  it('空条目直接返回空（不调模型）', async () => {
    let called = false;
    const result = await routeInbox([], {
      folders: [],
      tags: [],
      generate: async () => {
        called = true;
        return '{}';
      },
      buildMessages: fakeBuild,
    });
    expect(result).toEqual([]);
    expect(called).toBe(false);
  });

  it('JSON 坏掉时返回空而不是抛错', async () => {
    const result = await routeInbox(entries, {
      folders: [],
      tags: [],
      generate: fakeGenerate('抱歉，我无法处理'),
      buildMessages: fakeBuild,
    });
    expect(result).toEqual([]);
  });

  it('目录尾部斜杠归一', async () => {
    const result = await routeInbox(entries.slice(0, 1), {
      folders: ['工作/'],
      tags: [],
      generate: fakeGenerate('{"items":[{"id":"1","target":"工作","tags":[],"reason":"x"}]}'),
      buildMessages: fakeBuild,
    });
    expect(result[0]!.target).toBe('工作');
  });
});
