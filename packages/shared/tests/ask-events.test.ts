import { describe, expect, it } from 'vitest';
import { AiAskEventSchema } from '../src/ai-contracts';

describe('实时检索事件', () => {
  const event = {
    type: 'retrieval',
    requestId: 'r1',
    phase: 'candidate',
    hop: 0,
    paths: ['文档/甲.md'],
    total: 1,
  };
  it('只允许有上限的库内路径和统计，不允许正文等多余字段', () => {
    expect(AiAskEventSchema.safeParse(event).success).toBe(true);
    for (const paths of [
      ['../甲.md'],
      ['/tmp/甲.md'],
      ['a\\b.md'],
      ['C:/private/note.md'],
      ['note\u0000.md'],
      Array(33).fill('甲.md'),
      ['x'.repeat(4097)],
    ]) {
      expect(AiAskEventSchema.safeParse({ ...event, paths }).success).toBe(false);
    }
    expect(AiAskEventSchema.safeParse({ ...event, text: '正文' }).success).toBe(false);
  });
});
