/* eslint-disable no-undef -- window references run in the Electron renderer. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { launchApp } from './harness.mjs';

const questions = {
  advice: '同事说「生成 HTML 就能保存聊天记录」。这句话准确吗？',
  complete: '生成 HTML 文件，内容是星桥验收结果',
  incomplete: '生成 PDF 文件，内容是星桥验收结果',
};
const calls = new Map();
const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { messages, tools } = JSON.parse(body);
  const question = messages.findLast((message) => message.role === 'user').content;
  const count = (calls.get(question) ?? 0) + 1;
  calls.set(question, count);
  assert.ok(tools.some((tool) => tool.function.name === 'render_document'));
  if (question === questions.advice) {
    assert.ok(!messages[0].content.includes('这项任务还需交付'));
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(
      JSON.stringify({
        choices: [
          {
            message: { content: '保存聊天记录还需要将内容写入文件。' },
            finish_reason: 'stop',
          },
        ],
      }),
    );
    return;
  }
  const choice =
    count === 11
      ? { message: { content: '材料已查齐，现在整理并导出。' }, finish_reason: 'stop' }
      : {
          message: {
            tool_calls: [
              {
                id: `call_${count}`,
                type: 'function',
                function:
                  count === 1
                    ? {
                        name: 'declare_artifact',
                        arguments: JSON.stringify({
                          formats: [question === questions.complete ? 'html' : 'pdf'],
                        }),
                      }
                    : question === questions.complete && count === 12
                      ? {
                          name: 'render_document',
                          arguments: JSON.stringify({
                            title: '星桥验收结果',
                            markdown: '验收代号为星桥-312。',
                            formats: ['html'],
                          }),
                        }
                      : { name: 'list_files', arguments: '{"directory":""}' },
              },
            ],
          },
          finish_reason: 'tool_calls',
        };
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ choices: [choice] }));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let desktop;
try {
  desktop = await launchApp({ prefix: 'zznote-assistant-delivery-limit-' });
  const { app, page, vault } = desktop;
  const output = path.join(vault, '星桥验收结果.html');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, output);
  const configured = await page.evaluate(
    (endpoint) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'test-delivery',
          label: 'Delivery',
          model: 'test',
          endpoint,
          stream: false,
          timeout: 30,
        },
        sessionOnly: true,
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(configured.ok, true, JSON.stringify(configured));
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  const panel = page.locator('.ask-sidebar');
  const input = panel.getByRole('textbox', { name: 'AI 助手' });
  await input.fill(questions.advice);
  await input.press('Enter');
  await panel
    .locator('.reply[data-status="done"]')
    .getByText('保存聊天记录还需要将内容写入文件。')
    .waitFor();
  assert.equal(calls.get(questions.advice), 1);
  assert.equal(await panel.getByRole('button', { name: '保存 HTML', exact: true }).count(), 0);
  await input.fill(questions.complete);
  await input.press('Enter');
  const reply = panel.locator('.reply[data-status="done"]').last();
  await reply.getByRole('button', { name: '保存 HTML', exact: true }).click({ timeout: 12_000 });
  await reply.getByRole('status').filter({ hasText: '成品已保存' }).waitFor();
  assert.equal(await panel.getByRole('button', { name: '继续任务', exact: true }).count(), 0);
  assert.equal(calls.get(questions.complete), 12);
  assert.match(readFileSync(output, 'utf8'), /星桥-312/);

  await input.fill(questions.incomplete);
  await input.press('Enter');
  await panel.getByRole('button', { name: '继续任务', exact: true }).waitFor();
  assert.equal(calls.get(questions.incomplete), 12);
  assert.equal(await panel.getByRole('button', { name: '保存 PDF', exact: true }).count(), 0);
  console.log(
    '[agent-delivery-limit] final-call HTML delivered without another request and missing PDF stays resumable',
  );
} finally {
  await desktop?.close();
  await new Promise((resolve) => server.close(resolve));
}
