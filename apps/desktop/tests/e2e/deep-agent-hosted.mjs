/* eslint-disable no-undef -- page.evaluate runs in Electron */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { launchApp, seedNote } from './harness.mjs';

const question = '先深度检索星桥计划，再联网查上海天气，然后给出综合结论。';
const finalToolCount = 19;
const calls = [];
const problems = [];
let rejectFinal = true;
const failedFinalRequests = [];
let judges = 0;
let webRequests = 0;
const wallet = { availableMicros: 9999, reservedMicros: 0, rechargedMicros: 10000, spentMicros: 1 };

function toolTurn(name, args, id) {
  return {
    choices: [
      {
        message: {
          content: null,
          tool_calls: [
            { id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
  };
}

const server = createServer(async (request, response) => {
  try {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw || '{}');
    response.setHeader('Content-Type', 'application/json');
    const send = (value) => response.end(JSON.stringify(value));
    switch (request.url) {
      case '/auth/verify':
        return send({ token: 'local-fixture-session' });
      case '/pro/restore':
        return send({ license: null });
      case '/account':
        return send({ wallet });
      case '/ai/quote':
        return send({ maxChargeMicros: 10000 });
      case '/ai/generate': {
        assert.equal(request.headers.authorization, 'Bearer local-fixture-session');
        assert.match(body.messages[0].content, /证据判定器/);
        judges += 1;
        const user = body.messages.at(-1).content;
        const count = (user.slice(user.indexOf('候选段落')).match(/^\[\d+\]/gm) ?? []).length;
        const text = JSON.stringify({
          items: Array.from({ length: count }, (_, i) => ({
            id: i + 1,
            score: 0.95,
            role: 'answer',
          })),
          sufficient: true,
          missing: '',
        });
        response.setHeader('Content-Type', 'application/x-ndjson');
        return response.end(
          [
            JSON.stringify({ type: 'delta', text }),
            JSON.stringify({ type: 'done', chargedMicros: 1, wallet }),
            '',
          ].join('\n'),
        );
      }
      case '/ai/chat/completions': {
        assert.equal(request.headers.authorization, 'Bearer local-fixture-session');
        assert.equal(body.stream, false);
        assert.equal(body.max_tokens, 4096);
        assert.match(body.request_id, /^[0-9a-f-]{36}$/);
        assert.ok(body.tools.some(({ function: { name } }) => name === 'write_todos'));
        assert.ok(
          body.tools.every(({ function: { name } }) => name !== 'execute' && name !== 'task'),
        );
        const observations = body.messages.filter((message) => message.role === 'tool');
        calls.push(observations.map((message) => message.tool_call_id));
        if (!observations.length)
          return send(
            toolTurn(
              'write_todos',
              {
                todos: [
                  { content: '查笔记', status: 'in_progress' },
                  { content: '核实天气', status: 'pending' },
                ],
              },
              'call_plan',
            ),
          );
        assert.equal(observations[0].tool_call_id, 'call_plan');
        if (observations.length === 1)
          return send(toolTurn('search_notes', { query: '星桥计划', mode: 'deep' }, 'call_notes'));
        assert.match(observations[1].content, /完成三项检查/);
        assert.equal(observations[1].tool_call_id, 'call_notes');
        if (observations.length === 2)
          return send(toolTurn('web_search', { query: '上海天气' }, 'call_web'));
        assert.equal(observations[2].tool_call_id, 'call_web');
        assert.match(observations[2].content, /上海气象台/);
        if (observations.length < finalToolCount)
          return send(toolTurn('list_files', { directory: '' }, `list_${observations.length}`));
        if (rejectFinal) {
          assert.match(body.messages[0].content, /预算即将用完/);
          failedFinalRequests.push(body.request_id);
          if (failedFinalRequests.length > 1)
            assert.match(body.messages[0].content, /上一轮服务中断/);
          response.statusCode = 400;
          return send({ error: '内置 AI 生成失败，本次未扣费。' });
        }
        return send({
          choices: [
            {
              message: { content: '综合结论，计划已完成三项检查 [1]，天气见网页 1。' },
              finish_reason: 'stop',
            },
          ],
        });
      }
      default: {
        if (request.url.startsWith('/web?')) {
          const query = new URL(request.url, 'http://localhost').searchParams.get('q');
          assert.equal(query, '上海天气');
          webRequests += 1;
          return send({
            web: {
              results: [
                {
                  title: '上海气象台',
                  url: 'https://example.com/weather',
                  description: '当天早上更新。',
                },
              ],
            },
          });
        }
        return send({});
      }
    }
  } catch (error) {
    problems.push(error);
    response.statusCode = 500;
    response.end();
  }
});

async function connect(app, page) {
  await app.evaluate((_electron, base) => {
    const fetchOriginal = globalThis.fetch;
    process.env.ZZNOTE_BRAVE_SEARCH_API_KEY = 'local-web-fixture';
    globalThis.fetch = (request, options) =>
      fetchOriginal(
        String(request)
          .replace('https://supabase-proxy.runjam.app/functions/v1/platform/zznote', base)
          .replace('https://api.search.brave.com/res/v1/web/search', `${base}/web`),
        options,
      );
  }, `http://127.0.0.1:${server.address().port}`);
  const loggedIn = await page.evaluate(() =>
    window.zz.account.login({ email: 'deep-agent@example.com', code: '12345678' }),
  );
  assert.equal(loggedIn.ok, true, JSON.stringify(loggedIn));
}

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let running;
let restarted;
try {
  running = await launchApp({
    prefix: 'zz-deep-hosted-',
    seed: (vault) => seedNote(vault, '星桥计划.md', '# 星桥计划\n\n星桥计划已完成三项检查。'),
  });
  const { page, app, work, vault } = running;
  await connect(app, page);
  await page.waitForFunction(async () => {
    const result = await window.zz.ai.ask({ question: '星桥计划', forceSearch: true });
    return result.ok && result.data.sources.length > 0;
  });
  const result = await page.evaluate(async (question) => {
    const plans = [];
    const requestId = 'fixture-deep-agent';
    const dispose = window.zz.ai.onAskProgress((event) => {
      if (event.type === 'plan' && event.requestId === requestId) plans.push(event.plan);
    });
    const conversation = await window.zz.ai.conversation.create({});
    try {
      const reply = await window.zz.ai.ask({
        question,
        requestId,
        conversationId: conversation.data.id,
        agent: true,
      });
      return { reply, plans };
    } finally {
      dispose();
    }
  }, question);
  assert.equal(result.reply.ok, false, JSON.stringify(result.reply));
  assert.equal(result.reply.error.code, 'ZZ_AI_HOSTED_INTERRUPTED');
  assert.ok(
    result.plans.some((plan) =>
      plan.some((step) => step.content === '查笔记' && step.status === 'in_progress'),
    ),
  );
  assert.deepEqual(calls.slice(0, 4), [
    [],
    ['call_plan'],
    ['call_plan', 'call_notes'],
    ['call_plan', 'call_notes', 'call_web'],
  ]);
  const finalObservations = calls[finalToolCount];
  assert.equal(finalObservations.length, finalToolCount);
  assert.equal(calls.length, finalToolCount + 4);
  for (const observations of calls.slice(finalToolCount))
    assert.deepEqual(observations, finalObservations);
  assert.equal(new Set(failedFinalRequests).size, 4);
  assert.ok(judges >= 1);
  assert.equal(webRequests, 1);
  const judgeBefore = judges;
  await app.close();

  const require = createRequire(import.meta.url);
  const desktop = fileURLToPath(new URL('../..', import.meta.url));
  const env = {
    ...process.env,
    ZZNOTE_E2E: '1',
    ZZNOTE_USER_DATA: path.join(work, 'userData'),
    ZZNOTE_VAULT_ROOT: vault,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  rejectFinal = false;
  restarted = await electron.launch({
    executablePath: require('electron'),
    cwd: desktop,
    args: [desktop, '--no-sandbox', '--disable-gpu'],
    env,
  });
  const next = await restarted.firstWindow();
  await next.waitForFunction(() => typeof window.zz === 'object');
  await connect(restarted, next);
  await next.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await next.getByRole('button', { name: '问答历史', exact: true }).click();
  await next.locator('.history-title').filter({ hasText: '先深度检索星桥计划' }).click();
  await next.locator('.agent-resume-reason', { hasText: '内置 AI 生成中断' }).waitFor();
  await next.getByRole('button', { name: '继续任务', exact: true }).click();
  const reply = next.locator('.reply[data-status="done"]');
  await reply.getByText('综合结论，计划已完成三项检查', { exact: false }).waitFor();
  await reply.getByRole('button', { name: '网页 1 · 上海气象台' }).waitFor();
  assert.deepEqual(calls.at(-1), finalObservations);
  assert.equal(calls.length, finalToolCount + 5);
  assert.equal(judges, judgeBefore);
  assert.equal(webRequests, 1);
  assert.equal(await next.getByRole('button', { name: '继续任务', exact: true }).count(), 0);
  console.log('[deep-agent] 内置 AI 未扣费中断最多重试三次，重启可继续且不重复执行已完成工具');
} catch (error) {
  if (problems.length)
    throw new AggregateError(problems, 'Hosted fixture failed', { cause: error });
  throw error;
} finally {
  await restarted?.close();
  await running?.close();
  await new Promise((resolve) => server.close(resolve));
}
