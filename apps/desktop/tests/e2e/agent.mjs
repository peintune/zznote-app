/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

import { launchApp, seedNote } from './harness.mjs';
import {
  assertBudgetToolInventory,
  assertHostToolInventory,
  verifyWorkspaceExport,
  workspaceExportResponse,
  workspaceQuestion,
} from './agent-workspace-scenario.mjs';

const notePath = '临时/星桥计划.md';
const destination = '归档/临时/星桥计划.md';
const reportPath = '归档/进度报告.md';
const report = '# 进度报告\n\n星桥计划已完成三项检查。';
const questions = {
  greeting: '你好',
  report: '把星桥计划总结成报告并保存到归档',
  move: '把临时文件夹移动到归档',
  weather: '上海天气',
  liveWeather: '上海今日天气',
  unsafe: '测试非法路径',
  interrupted: '切换模型后继续这项测试',
  budget: '总结笔记并测试模型调用上限',
  budgetExport: '总结星桥计划，然后导出 HTML 报告',
  toolRecovery: '用星桥计划笔记测试助手工具修正',
  exportFallback: '根据星桥计划生成 HTML 文件，测试文档正文兜底',
  truncated: '测试被截断的总结',
};
const requests = [];
const failures = [];

function tool(name, args) {
  return {
    id: `call_${name}`,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  };
}

const server = createServer(async (request, response) => {
  try {
    let body = '';
    for await (const chunk of request) body += chunk;
    const { messages, tools, model } = JSON.parse(body);
    const question = messages.findLast((message) => message.role === 'user').content;
    const observations = messages.filter((message) => message.role === 'tool');
    const names = tools?.map((entry) => entry.function.name) ?? [];
    requests.push({ question, observations, names });
    assertHostToolInventory(names);
    let call;
    let text;
    switch (question) {
      case questions.greeting:
        text = '你好，我是通用助手。';
        break;
      case questions.report:
        if (!observations.length) call = tool('search_notes', { query: '星桥计划' });
        else if (observations.length === 1) {
          assert.match(observations[0].content, /完成三项检查/);
          assert.equal(observations[0].tool_call_id, 'call_search_notes');
          assert.equal(messages.at(-2).tool_calls[0].id, 'call_search_notes');
          call = tool('propose_report', { path: reportPath, content: report });
        } else {
          assert.match(observations.at(-1).content, /awaiting_user_confirmation/);
          text = '报告已拟好 [1]，请确认保存。';
        }
        break;
      case questions.move:
        if (!observations.length) call = tool('list_files', { directory: '' });
        else if (observations.length === 1) {
          assert.match(observations[0].content, /临时/);
          assert.match(observations[0].content, /归档/);
          call = tool('propose_move', { from: '临时', directory: '归档' });
        } else {
          assert.match(observations.at(-1).content, /awaiting_user_confirmation/);
          text = '确认后会移动临时文件夹。';
        }
        break;
      case questions.weather:
        if (!observations.length) call = tool('web_search', { query: '上海天气' });
        else {
          assert.match(observations[0].content, /尚未配置/);
          text = '当前无法核实上海天气。';
        }
        break;
      case questions.liveWeather:
        if (!observations.length) call = tool('web_search', { query: '星桥计划已完成三项检查' });
        else if (observations.length === 1) {
          assert.match(observations[0].content, /本条用户消息/);
          call = { ...tool('web_search', { query: '上海今日天气' }), id: 'call_public_weather' };
        } else {
          assert.match(observations.at(-1).content, /上海气象台/);
          text = '已找到上海气象台发布的天气信息（网页 1）。';
        }
        break;
      case questions.unsafe:
        if (!observations.length) call = tool('propose_move', { from: '../外部', directory: '' });
        else {
          assert.match(observations[0].content, /无效/);
          text = '请使用笔记库内的路径。';
        }
        break;
      case questions.interrupted:
        if (model === 'test') {
          if (!observations.length) call = tool('list_files', { directory: '' });
          else return response.writeHead(503).end();
        } else {
          assert.equal(model, 'test-new');
          assert.equal(observations.length, 0);
          text = '当前模型已重新完成任务。';
        }
        break;
      case questions.budget:
        if (!messages[0].content.includes('预算即将用完')) {
          call = {
            ...tool('search_notes', { query: '星桥计划' }),
            id: `budget_${observations.length}`,
          };
        } else {
          assert.equal(observations.length, 11);
          assert.match(observations[0].content, /完成三项检查/);
          assert.match(messages[0].content, /预算即将用完/);
          text = '根据已有证据，星桥计划已完成三项检查 [1]。';
        }
        break;
      case questions.truncated:
        return response.end(
          JSON.stringify({
            choices: [{ message: { content: '已整理的第一部分。' }, finish_reason: 'length' }],
          }),
        );
      case questions.toolRecovery:
        if (!observations.length) {
          call = tool('search_notes', { query: '星桥计划' });
        } else if (!messages[0].content.includes('上一条工具请求无法执行')) {
          call = tool('write_file', { path: '未获授权.md', content: '测试' });
        } else {
          assert.equal(observations.length, 1);
          assert.match(observations[0].content, /星桥计划/);
          text = '已依据现有笔记完成回答 [1]。';
        }
        break;
      case questions.exportFallback:
        if (!observations.length) {
          call = tool('search_notes', { query: '星桥计划' });
        } else if (observations.length > 1) {
          text = '文档已生成 [1]。';
        } else if (messages[0].content.includes('上一条工具请求无法执行')) {
          call = tool('render_document', {
            title: '导出恢复',
            markdown: '星桥计划已完成三项检查 [1]。',
            formats: ['html'],
          });
        } else {
          call = tool('write_file', { path: '未获授权.md', content: '测试' });
        }
        break;
      case questions.budgetExport:
        if (observations.length < 10) {
          call = {
            ...tool('search_notes', { query: '星桥计划' }),
            id: `export_${observations.length}`,
          };
        } else if (observations.length === 10) {
          assert.equal(observations.length, 10);
          assert.doesNotMatch(observations[0].content, /网站导航残片|网页样式噪音/);
          call = tool('render_document', {
            title: '验收报告',
            markdown: '**结论**：星桥计划已完成三项检查 [1]。',
            formats: ['html'],
          });
        } else {
          assert.equal(observations.length, 11);
          assert.match(observations.at(-1).content, /"format":"html","status":"ready"/);
          text =
            '## 已生成 HTML\n\n**结论**：三项检查已完成 [1]。\n\n| 项目 | 状态 |\n| --- | --- |\n| 检查 | 完成 |\n\n`代码 [1]`\n\n<img src="https://invalid.example/hidden.png">';
        }
        break;
      case workspaceQuestion:
        ({ call, text } = workspaceExportResponse(observations, messages[0].content, tool));
        break;
      default:
        assert.fail('Unexpected test question');
    }
    response.end(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: text ?? null,
              ...(call ? { tool_calls: [call] } : {}),
            },
            finish_reason: call ? 'tool_calls' : 'stop',
          },
        ],
      }),
    );
  } catch (error) {
    failures.push(error);
    response.writeHead(500).end();
  }
});

delete process.env.ZZNOTE_BRAVE_SEARCH_API_KEY;
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let app;
try {
  app = await launchApp({
    prefix: 'zz-agent-',
    seed(vault) {
      seedNote(vault, notePath, '# 星桥计划\n\n星桥计划已完成三项检查。 <nav>网站导航残片</nav>');
      writeFileSync(
        path.join(vault, '星桥计划-网页快照.html'),
        '<title>星桥计划</title><p>星桥计划网页样式噪音</p>',
      );
      mkdirSync(path.join(vault, '归档'));
    },
  });
  const { page, vault, work } = app;
  await page.waitForFunction(
    async (question) => {
      const result = await window.zz.ai.ask({ question, forceSearch: true });
      return result.ok && result.data.sources.length > 0;
    },
    '星桥计划',
    { timeout: 20000 },
  );
  const saveModel = (model) =>
    page.evaluate(
      ({ endpoint, model }) =>
        window.zz.ai.saveProvider({
          provider: {
            id: 'agent-fixture',
            label: 'Agent 测试',
            model,
            endpoint,
            stream: false,
            timeout: 30,
          },
          sessionOnly: true,
        }),
      { endpoint: `http://127.0.0.1:${server.address().port}/v1`, model },
    );
  const saved = await saveModel('test');
  assert.equal(saved.ok, true, JSON.stringify(saved));

  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  const panel = page.locator('.ask-sidebar');
  assert.equal(await panel.locator('.ask-mode').count(), 0);
  const input = panel.getByRole('textbox', { name: 'AI 助手' });
  const last = panel.locator('.reply[data-status="done"]').last();
  async function ask(question, expected) {
    await input.fill(question);
    await input.press('Enter');
    await last.locator('.answer').getByText(expected, { exact: false }).waitFor();
  }
  await ask(questions.greeting, '你好，我是通用助手。');
  assert.equal(requests.filter((request) => request.question === questions.greeting).length, 1);

  await ask(questions.report, '报告已拟好');
  assert.equal(await last.locator('.cite').count(), 1);
  await last.getByText('查看报告正文').click();
  assert.match(await last.locator('pre').innerText(), /完成三项检查/);
  assert.equal(existsSync(path.join(vault, reportPath)), false);
  await last.getByRole('button', { name: '确认执行' }).click();
  await last.getByText('已完成', { exact: true }).waitFor();
  const savedReport = readFileSync(path.join(vault, reportPath), 'utf8');
  assert.ok(savedReport.startsWith(`${report}\n\n## 本地知识库来源\n`));
  assert.match(savedReport, /临时\/星桥计划\.md/);

  await ask(questions.move, '确认后会移动临时文件夹。');
  assert.equal(existsSync(path.join(vault, notePath)), true);
  assert.equal(existsSync(path.join(vault, destination)), false);
  await last.getByRole('button', { name: '确认执行' }).click();
  await last.getByText('已完成', { exact: true }).waitFor();
  assert.equal(existsSync(path.join(vault, notePath)), false);
  assert.equal(existsSync(path.join(vault, destination)), true);
  await page.waitForFunction(async (expectedPath) => {
    const result = await window.zz.ai.ask({ question: '星桥计划', forceSearch: true });
    return result.ok && result.data.sources.some((source) => source.path === expectedPath);
  }, destination);

  const replay = await page.evaluate(async () => {
    const [{ id: conversationId }] = (await window.zz.ai.conversation.list({})).data;
    const { messages } = (await window.zz.ai.conversation.get({ id: conversationId })).data;
    const { vaults } = (await window.zz.vault.list({})).data;
    const message = messages.at(-1);
    return {
      applied: message.meta.appliedActions,
      result: await window.zz.ai.applyAgentAction({
        conversationId,
        messageId: message.id,
        vaultId: vaults.find((entry) => entry.active).id,
        actionIndex: 0,
      }),
    };
  });
  assert.deepEqual(replay.applied, [0]);
  assert.equal(replay.result.ok, false);

  await ask(questions.unsafe, '请使用笔记库内的路径。');
  assert.equal(await last.locator('.agent-action').count(), 0);
  await ask(questions.weather, '当前无法核实上海天气。');
  await app.app.evaluate(() => {
    process.env.ZZNOTE_BRAVE_SEARCH_API_KEY = 'fixture-search-key';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      if (url.hostname !== 'api.search.brave.com') return originalFetch(input, options);
      if (url.searchParams.get('q') !== '上海今日天气') throw new Error('Unexpected query');
      return Response.json({
        web: {
          results: [
            {
              title: '上海气象台',
              url: 'https://example.com/weather',
              description: '天气预报更新于今天 08:00。',
            },
          ],
        },
      });
    };
  });
  await ask(questions.liveWeather, '已找到上海气象台发布的天气信息');
  await last.getByRole('button', { name: '网页 1 · 上海气象台' }).waitFor();
  await panel.getByRole('button', { name: '新建会话', exact: true }).click();
  await input.fill(questions.interrupted);
  await input.press('Enter');
  await panel.getByRole('button', { name: '继续任务', exact: true }).waitFor();
  assert.equal(await input.isEnabled(), true);
  assert.equal((await saveModel('test-new')).ok, true);
  await ask(questions.greeting, '你好，我是通用助手。');
  await panel.getByRole('button', { name: '问答历史', exact: true }).click();
  await panel.locator('.history-title', { hasText: questions.interrupted }).click();
  await panel.getByRole('button', { name: '用当前模型重新运行', exact: true }).click();
  await last.getByText('当前模型已重新完成任务。').waitFor();
  await ask(questions.budget, '根据已有证据，星桥计划已完成三项检查');
  assertBudgetToolInventory(requests.filter((request) => request.question === questions.budget));
  const exported = path.join(work, 'budget-export.html');
  await app.app.evaluate(({ dialog }, filename) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename });
  }, exported);
  await ask(questions.budgetExport, '已生成 HTML');
  await last.locator('.answer strong', { hasText: '结论' }).waitFor();
  await last.locator('.answer table').waitFor();
  assert.equal(await last.locator('.answer .cite').count(), 1);
  assert.equal(await last.locator('.answer img').count(), 0);
  assert.doesNotMatch(await last.innerText(), /网站导航残片|网页快照/);
  await last.getByRole('button', { name: '保存 HTML' }).click();
  await last.getByRole('status').filter({ hasText: '成品已保存' }).waitFor();
  const html = readFileSync(exported, 'utf8');
  assert.match(html, /三项检查/);
  assert.match(html, /本地知识库来源/);
  await ask(questions.toolRecovery, '已依据现有笔记完成回答');
  assert.equal(requests.filter((request) => request.question === questions.toolRecovery).length, 3);
  assert.equal(existsSync(path.join(vault, '未获授权.md')), false);
  const recovered = path.join(work, 'recover-export.html');
  await app.app.evaluate(({ dialog }, filename) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename });
  }, recovered);
  await ask(questions.exportFallback, '文档已生成');
  await last.getByRole('button', { name: '保存 HTML' }).click();
  await last.getByRole('status').filter({ hasText: '成品已保存' }).waitFor();
  assert.match(readFileSync(recovered, 'utf8'), /导出恢复/);
  assert.equal(
    requests.filter((request) => request.question === questions.exportFallback).length,
    4,
  );
  await verifyWorkspaceExport({ app, ask, last, vault, work });
  await input.fill(questions.truncated);
  await input.press('Enter');
  await panel
    .getByRole('alert')
    .getByText('模型回答被截断。可以继续任务或缩小问题范围。')
    .waitFor();
  await panel.locator('.answer.partial').getByText('已整理的第一部分。').waitFor();
  await panel.getByRole('button', { name: '继续任务', exact: true }).waitFor();
  console.log(
    '[agent] note citations, Markdown, web lookup, replay, file approval and budgeted export passed',
  );
} catch (error) {
  if (failures.length) throw new AggregateError(failures, 'Agent fixture failed', { cause: error });
  throw error;
} finally {
  await app?.close();
  await new Promise((resolve) => server.close(resolve));
}
