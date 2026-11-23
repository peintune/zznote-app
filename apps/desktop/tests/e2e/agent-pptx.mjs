/* eslint-disable no-undef -- window references run in the Electron renderer. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { launchApp, seedNote } from './harness.mjs';

const marker = '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="read_file"/>';
const calls = [];
const server = createServer(async (request, response) => {
  let body = '';
  for await (const bytes of request) body += bytes;
  const { messages, tools, thinking } = JSON.parse(body);
  calls.push({
    tools: tools?.map((entry) => entry.function.name) ?? [],
    evidence: messages.some((m) => m.content?.includes('远帆-719')),
    thinking: thinking?.type,
    replay: messages.some(
      (m) => m.tool_calls?.length && m.reasoning_content === 'fixture reasoning',
    ),
  });
  const invoke = (name, args) => ({
    message: {
      tool_calls: [
        {
          id: `call_${name}`,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
      reasoning_content: 'fixture reasoning',
    },
    finish_reason: 'tool_calls',
  });
  let choice;
  switch (calls.length) {
    case 1:
      choice = invoke('search_notes', { query: '远帆验收' });
      break;
    case 2:
      choice = { message: { content: marker }, finish_reason: 'stop' };
      break;
    case 3:
      choice = invoke('read_document', { file: '远帆验收.md' });
      break;
    case 4:
      choice = invoke('render_document', {
        title: '远帆验收',
        markdown: '## 验收结论\n\n验收代号为远帆-719 [1]。',
        formats: ['pptx'],
      });
      break;
    case 5:
      choice = invoke('inspect_document', {
        id: JSON.parse(messages.at(-1).content).id,
        format: 'pptx',
      });
      break;
    default:
      choice = { message: { content: '成品已生成并核对。' }, finish_reason: 'stop' };
  }
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ choices: [choice] }));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let desktop;
try {
  desktop = await launchApp({
    prefix: 'zznote-assistant-pptx-',
    seed: (vault) =>
      seedNote(vault, '远帆验收.md', '# 远帆验收\n\n验收代号为远帆-719，已经完成预览与保存检查。'),
  });
  const { app, page, vault } = desktop;
  const filename = '远帆报告.pptx';
  const output = path.join(vault, filename);
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, output);
  const saved = await page.evaluate(
    (endpoint) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'test-pptx',
          label: 'PPTX test',
          model: 'deepseek-v4.1-flash',
          endpoint,
          stream: false,
          timeout: 30,
        },
        sessionOnly: true,
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(saved.ok, true);
  await page.waitForFunction(async () => {
    const result = await window.zz.ai.ask({ question: '远帆验收', forceSearch: true });
    return result.ok && result.data.sources.length > 0;
  });
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  const assistant = page.locator('.ask-sidebar');
  const composer = assistant.getByRole('textbox', { name: 'AI 助手' });
  await composer.fill('根据远帆验收笔记生成 PPT 文件。');
  await composer.press('Enter');
  const reply = assistant.locator('.reply[data-status="done"]');
  await reply.getByRole('button', { name: '保存 PPTX', exact: true }).click();
  await reply.getByRole('status').filter({ hasText: '成品已保存' }).waitFor();
  assert.doesNotMatch(await reply.innerText(), /DSML|read_file/);
  assert.equal(calls.length, 6);
  assert.ok(calls[2].tools.includes('read_document'));
  assert.ok(calls.every((turn) => !turn.tools.includes('read_file')));
  assert.ok(calls.every((turn) => turn.thinking === 'enabled'));
  assert.equal(calls.at(-1).replay, true);
  assert.equal(readFileSync(output).subarray(0, 2).toString(), 'PK');
  const parsed = await page.evaluate((relPath) => window.zz.vault.readDoc({ relPath }), filename);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.data.slides.length >= 3);
  assert.match(parsed.data.text, /远帆-719/);
  assert.match(parsed.data.text, /本地知识库来源/);
  assert.doesNotMatch(parsed.data.text, /DSML|read_file/);
  console.log(
    '[agent-pptx] Model recovered structured calls, replayed reasoning and verified the saved PPTX.',
  );
} finally {
  await desktop?.close();
  await new Promise((resolve) => server.close(resolve));
}
