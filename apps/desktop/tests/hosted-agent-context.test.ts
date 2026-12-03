import type { ChatMessage, ToolDefinition } from '@zznote/ai';
import { expect, it } from 'vitest';
import { fitHostedAgentContext } from '../src/main/hosted-agent-context';

const question: ChatMessage = { role: 'user', content: '总结现有证据' };
const tools: ToolDefinition[] = [
  { type: 'function', function: { name: 'read_page', description: '', parameters: {} } },
];
const bytes = (messages: ChatMessage[]) => Buffer.byteLength(JSON.stringify({ messages, tools }));

function exchange(id: string, content: string, args = '{}'): ChatMessage[] {
  return [
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id, type: 'function', function: { name: 'read_page', arguments: args } }],
    },
    { role: 'tool', content, tool_call_id: id },
  ];
}

it('keeps a 107 KB normal turn and shrinks a retry without changing the saved messages', () => {
  const evidence = '网页 1，核实结论。'.concat('内容。'.repeat(11_800));
  const messages = [question, ...exchange('read-1', evidence), ...exchange('read-2', '最新发现')];
  expect(bytes(messages)).toBeGreaterThan(106_000);
  expect(fitHostedAgentContext(messages, tools, 0)).toBe(messages);
  const retry = fitHostedAgentContext(messages, tools, 1);
  expect(bytes(retry)).toBeLessThanOrEqual(76_000);
  expect(retry.map((message) => message.role)).toEqual(messages.map((message) => message.role));
  expect(retry[2]).toMatchObject({
    tool_call_id: 'read-1',
    content: expect.stringContaining('网页 1'),
  });
  expect(retry.at(-1)).toEqual(messages.at(-1));
  expect(messages[2]?.content).toBe(evidence);
});

it('summarizes whole older exchanges when their arguments alone exceed the retry target', () => {
  const args = JSON.stringify({ draft: '已有成品内容。'.repeat(4_000) });
  const messages = [
    question,
    ...exchange('draft', '成品已生成。', args),
    ...exchange('recent', '最新证据'),
  ];
  const retry = fitHostedAgentContext(messages, tools, 3);
  expect(bytes(retry)).toBeLessThanOrEqual(44_000);
  expect(retry[0]).toEqual(question);
  expect(retry[1]).toEqual({
    role: 'assistant',
    content: expect.stringContaining('成品已生成。'),
  });
  expect(retry.slice(-2)).toEqual(messages.slice(-2));
});
