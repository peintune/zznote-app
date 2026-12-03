/* eslint-disable no-undef -- window references run in the Electron renderer. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { launchApp, seedNote } from './harness.mjs';

const questions = {
  advice: '同事说「生成 HTML 就能保存聊天记录」。这句话准确吗？',
  complete: '生成 HTML 文件，内容是星桥验收结果',
  incomplete: '生成 PDF 文件，内容是星桥验收结果',
  research: '结合笔记深入研究并总结星桥计划',
};
const calls = new Map();
const assistantCallLimit = 20;
let judgeCalls = 0;
const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { messages, tools } = JSON.parse(body);
  const question = messages.findLast((message) => message.role === 'user').content;
  const send = (choice) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [choice] }));
  };
  if (messages[0].content.includes('证据判定器')) {
    judgeCalls++;
    const candidates = question.slice(question.indexOf('候选段落')).match(/^\[\d+\]/gm) ?? [];
    return send({
      message: {
        content: JSON.stringify({
          items: candidates.map((_, i) => ({ id: i + 1, score: 0.95, role: 'answer' })),
          sufficient: true,
          missing: '',
        }),
      },
      finish_reason: 'stop',
    });
  }
  const count = (calls.get(question) ?? 0) + 1;
  calls.set(question, count);
  assert.ok(tools.some((tool) => tool.function.name === 'render_document'));
  if (question === questions.advice) {
    assert.ok(!messages[0].content.includes('这项任务还需交付'));
    return send({
      message: { content: '保存聊天记录还需要将内容写入文件。' },
      finish_reason: 'stop',
    });
  }
  if (question === questions.research) {
    if (count === assistantCallLimit) {
      const observations = messages.filter((message) => message.role === 'tool');
      assert.match(observations[4].content, /星桥-312/);
      return send({
        message: { content: '综合五次查询，星桥计划已完成内部验收 [1]。' },
        finish_reason: 'stop',
      });
    }
    return send({
      message: {
        tool_calls: [
          {
            id: `research_${count}`,
            type: 'function',
            function:
              count <= 5
                ? { name: 'search_notes', arguments: '{"query":"星桥计划","mode":"deep"}' }
                : { name: 'list_files', arguments: '{"directory":""}' },
          },
        ],
      },
      finish_reason: 'tool_calls',
    });
  }
  const choice =
    count === assistantCallLimit - 1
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
                    : question === questions.complete && count === assistantCallLimit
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
  send(choice);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let desktop;
try {
  desktop = await launchApp({
    prefix: 'zznote-assistant-delivery-limit-',
    seed: (vault) =>
      seedNote(vault, '星桥计划.md', '# 星桥计划\n\n星桥计划已完成内部验收，代号星桥-312。'),
  });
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
  assert.equal(calls.get(questions.complete), assistantCallLimit);
  assert.match(readFileSync(output, 'utf8'), /星桥-312/);

  await input.fill(questions.incomplete);
  await input.press('Enter');
  await panel.getByRole('button', { name: '继续任务', exact: true }).waitFor();
  await panel.locator('.agent-resume-reason', { hasText: '本轮调用次数已用完' }).waitFor();
  assert.equal(calls.get(questions.incomplete), assistantCallLimit);
  assert.equal(await panel.getByRole('button', { name: '保存 PDF', exact: true }).count(), 0);
  await panel.getByRole('button', { name: '新建会话' }).click();
  await panel.getByRole('button', { name: '问答历史', exact: true }).click();
  await panel.locator('.history-title', { hasText: questions.advice }).click();
  await panel.locator('.agent-resume-reason', { hasText: '上次达到了模型调用上限' }).waitFor();

  await input.fill(questions.research);
  await input.press('Enter');
  await panel
    .locator('.reply[data-status="done"]')
    .getByText('综合五次查询，星桥计划已完成内部验收', { exact: false })
    .waitFor();
  assert.equal(judgeCalls, 4);
  assert.equal(calls.get(questions.research), assistantCallLimit);
  assert.equal(await panel.getByRole('button', { name: '继续任务', exact: true }).count(), 0);
  console.log(
    '[agent-delivery-limit] independent judge budget, final-call delivery and restored pause reason passed',
  );
} finally {
  await desktop?.close();
  await new Promise((resolve) => server.close(resolve));
}
