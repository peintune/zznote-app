/* eslint-disable no-undef -- page.evaluate runs in Electron */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { launchApp, seedNote } from './harness.mjs';

const problems = [];
const requests = [];
const changes = [
  { kind: 'mkdir', path: '归档/第一批' },
  { kind: 'move', from: '临时/A.md', to: '归档/第一批/A.md' },
  { kind: 'move', from: '临时/B.md', to: '归档/改名.md' },
];
function call(name, args, id = name) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

const server = createServer(async (request, response) => {
  try {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const input = JSON.parse(raw);
    const observations = input.messages.filter((message) => message.role === 'tool');
    const tools = input.tools.map((tool) => tool.function.name);
    assert.ok(
      ['read_document', 'plan_changes', 'render_document'].every((name) => tools.includes(name)),
    );
    requests.push(observations.length);
    let pending;
    if (!observations.length) pending = [call('read_document', { file: '临时/A.md' })];
    if (observations.length === 1) {
      assert.match(observations[0].content, /蓝鲸项目完成了验证/);
      pending = [
        call('plan_changes', { changes }),
        call('render_document', {
          title: '验收报告',
          markdown:
            '## 结论\n\n蓝鲸项目完成了验证。\n\n<script>alert(1)</script>\n\n![远程图](https://invalid.example/track.png)',
          formats: ['pdf', 'docx', 'html'],
        }),
      ];
    }
    if (!pending) {
      assert.equal(observations.length, 3);
      assert.match(
        observations.find((item) => item.tool_call_id === 'plan_changes').content,
        /awaiting_user_confirmation/,
      );
      const document = JSON.parse(
        observations.find((item) => item.tool_call_id === 'render_document').content,
      );
      assert.ok(document.formats.every((item) => item.status === 'ready' && item.bytes > 0));
    }
    response.end(
      JSON.stringify({
        choices: [
          {
            message: pending
              ? { content: null, tool_calls: pending }
              : { content: '三份成品已生成，文件整理待确认。' },
            finish_reason: pending ? 'tool_calls' : 'stop',
          },
        ],
      }),
    );
  } catch (error) {
    problems.push(error);
    response.writeHead(500).end();
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let running;
try {
  running = await launchApp({
    prefix: 'zz-agent-files-',
    seed(vault) {
      seedNote(vault, '临时/A.md', '# A\n\n蓝鲸项目完成了验证。');
      seedNote(vault, '临时/B.md', '# B');
      seedNote(vault, '索引.md', '[[临时/A]] 和 [[临时/B]]');
      mkdirSync(path.join(vault, '归档'));
    },
  });
  const { page, app, vault, work } = running;
  await app.evaluate(({ dialog }, directory) => {
    dialog.showSaveDialog = async (options) => ({
      canceled: false,
      filePath: `${directory}/${options.defaultPath}`,
    });
  }, work);
  const saved = await page.evaluate(
    (endpoint) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'agent-files-fixture',
          label: '本地测试',
          model: 'test',
          endpoint,
          stream: false,
          timeout: 30,
        },
        sessionOnly: true,
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(saved.ok, true, JSON.stringify(saved));
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  const panel = page.locator('.ask-sidebar');
  const input = panel.getByRole('textbox', { name: 'AI 助手' });
  await input.fill('整理临时文件，并生成 PDF、Word 和 HTML 验收报告');
  await input.press('Enter');
  const batch = panel.locator('.agent-batch');
  await batch.getByRole('button', { name: '确认并执行清单' }).waitFor();
  assert.equal(await batch.getByText('归档/第一批/A.md', { exact: true }).count(), 1);
  assert.equal(await batch.getByText('[[归档/改名]]', { exact: true }).count(), 1);
  assert.equal(existsSync(path.join(vault, '归档/第一批')), false);
  assert.equal(existsSync(path.join(vault, '临时/A.md')), true);
  writeFileSync(path.join(vault, '归档/改名.md'), '冲突文件');
  await batch.getByRole('button', { name: '确认并执行清单' }).click();
  const retry = batch.getByRole('button', { name: '重试未完成项' });
  await retry.waitFor();
  assert.equal(readFileSync(path.join(vault, '归档/改名.md'), 'utf8'), '冲突文件');
  assert.equal(existsSync(path.join(vault, '归档/第一批/A.md')), true);
  assert.equal(existsSync(path.join(vault, '临时/B.md')), true);
  rmSync(path.join(vault, '归档/改名.md'));
  await retry.click();
  await batch.getByRole('status').filter({ hasText: '待处理 0 项' }).waitFor();
  assert.equal(
    readFileSync(path.join(vault, '索引.md'), 'utf8'),
    '[[归档/第一批/A]] 和 [[归档/改名]]',
  );

  const document = panel.locator('.agent-document');
  await document.getByRole('button', { name: '预览正文' }).click();
  await document.frameLocator('iframe').getByRole('heading', { name: '结论' }).waitFor();
  for (const [label, extension] of [
    ['PDF', 'pdf'],
    ['Word', 'docx'],
    ['HTML', 'html'],
  ]) {
    await document.getByRole('button', { name: `保存 ${label}` }).click();
    await document.getByRole('status').filter({ hasText: '成品已保存' }).waitFor();
    assert.ok(existsSync(path.join(work, `验收报告.${extension}`)));
  }
  assert.match(readFileSync(path.join(work, '验收报告.pdf')).subarray(0, 8).toString(), /^%PDF-/);
  const docx = readFileSync(path.join(work, '验收报告.docx'));
  assert.equal(docx.subarray(0, 2).toString(), 'PK');
  assert.ok(docx.includes(Buffer.from('word/document.xml')));
  const html = readFileSync(path.join(work, '验收报告.html'), 'utf8');
  assert.match(html, /蓝鲸项目完成了验证/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /<script>|<img src="https:/);
  assert.deepEqual(requests, [0, 1, 3]);
  console.log(
    '[agent-files] document read, preview before write, partial batch retry, reference updates, and three real exports passed',
  );
} catch (error) {
  if (problems.length)
    throw new AggregateError(problems, 'Agent files fixture failed', { cause: error });
  throw error;
} finally {
  await running?.close();
  await new Promise((resolve) => server.close(resolve));
}
