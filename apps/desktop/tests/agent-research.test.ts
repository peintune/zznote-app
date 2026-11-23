import { isToolMessage } from '@langchain/core/messages';
import { beforeEach, expect, it, vi } from 'vitest';
import { evidenceFrom, type AgentEvidence } from '../src/main/agent-evidence';
import { researchTools, type SearchNotes } from '../src/main/agent-research';
import { searchPublicWeb } from '../src/main/agent-web';

vi.mock('../src/main/agent-web', () => ({ searchPublicWeb: vi.fn() }));
const web = vi.mocked(searchPublicWeb);
const note = { index: 4, path: '项目/测试.md', title: '测试', line: 2, snippet: '内部验证结果' };

beforeEach(() => {
  web.mockReset();
});

function research(evidence: AgentEvidence, searchNotes: SearchNotes, webQuery: string) {
  const name = 'research_sources';
  const tool = researchTools({
    evidence: () => evidence,
    question: '结合项目记录和公开主题城市防汛写报告',
    scope: { folder: '项目' },
    signal: new AbortController().signal,
    reserveCall: () => undefined,
    searchNotes,
  }).find((entry) => entry.name === name)!;
  return tool.invoke({
    type: 'tool_call',
    id: 'combined-1',
    name,
    args: { localQuery: '项目记录', webQuery },
  });
}

it('starts both branches concurrently and checkpoints the scoped and public evidence', async () => {
  const gate = Promise.withResolvers<void>();
  const searchNotes = vi.fn<SearchNotes>(async () => {
    await gate.promise;
    return [note, { ...note, path: '库外范围.md' }];
  });
  web.mockImplementation(async () => {
    await gate.promise;
    return [{ title: '公开指南', excerpt: '摘要', url: 'https://example.com/guide' }];
  });
  const pending = research(evidenceFrom([]), searchNotes, '城市防汛');
  try {
    await vi.waitFor(() => {
      expect(searchNotes).toHaveBeenCalledWith('项目记录', 'quick', expect.any(Function));
      expect(web).toHaveBeenCalledWith('城市防汛', expect.any(AbortSignal));
    });
  } finally {
    gate.resolve();
  }
  const observation = await pending;
  expect(isToolMessage(observation)).toBe(true);
  expect(evidenceFrom([observation])).toMatchObject({
    sources: [{ ...note, index: 1 }],
    webSources: [{ index: 1, title: '公开指南' }],
  });
});

it('keeps local evidence when public search is unavailable and rejects invented search terms', async () => {
  web.mockRejectedValue(new Error('联网搜索暂不可用'));
  for (const [query, error] of [
    ['城市防汛', '联网搜索暂不可用'],
    ['内部验证结果', '原样出现'],
  ] as const) {
    const observation = await research(evidenceFrom([]), async () => [note], query);
    expect(observation.content).toContain(error);
    expect(evidenceFrom([observation]).sources).toEqual([{ ...note, index: 1 }]);
  }
  expect(web).toHaveBeenCalledTimes(1);
});
