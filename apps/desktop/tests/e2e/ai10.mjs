/**
 * AI-10 验收：问笔记走真实判定器。
 *
 * 在真实 Electron 里起一个**假的 OpenAI 兼容服务**，让问笔记走完整链路：
 * 检索 → 判定请求 → 生成请求 → 带引用的回答。验证三件之前只在单测里被假数据覆盖、
 * 从未在真实进程里跑过的事：
 *
 * 1. 判定请求带着 `temperature: 0`，且用的是 `judge_evidence` 预设；
 * 2. 第 2 跳的判定请求里带着第 1 跳选中的证据与 `missing`；
 * 3. 判定服务不可用时，界面显示「降级」提示，而不是把它当成正常结果。
 *
 * 假服务按请求内容分流：判定请求（system 里含「证据判定器」）与生成请求（含「知识库助手」）。
 * 这不是在测模型答得好不好，而是在测**接线**。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import { createServer } from 'node:http';

import { launchApp, seedNote } from './harness.mjs';

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

/** 假服务的行为开关与请求记录。 */
const state = {
  /** 判定请求是否返回 500（模拟判定服务不可用）。 */
  judgeDown: false,
  judgeRequests: [],
  answerRequests: [],
};

/** 构造一个非流式的 OpenAI 兼容响应。 */
function completion(content) {
  return JSON.stringify({
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 10 },
  });
}

const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    const payload = JSON.parse(body || '{}');
    const system = payload.messages?.find((message) => message.role === 'system')?.content ?? '';
    const user = payload.messages?.find((message) => message.role === 'user')?.content ?? '';

    if (system.includes('证据判定器')) {
      state.judgeRequests.push(payload);
      if (state.judgeDown) {
        response.writeHead(500, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'upstream down' } }));
        return;
      }
      // 把候选里含「握手」的判成桥接段，其余判无关；永远说「还不够」，推动第 2 跳。
      const candidates = user.slice(user.indexOf('候选段落'));
      const blocks = candidates.split(/\n\n(?=\[\d+\])/).filter((block) => /\[\d+\]/.test(block));
      const items = blocks.map((block, index) => {
        const bridge = block.includes('握手');
        return {
          id: index + 1,
          score: bridge ? 0.9 : 0.05,
          role: bridge ? 'bridge' : 'irrelevant',
        };
      });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        completion(JSON.stringify({ items, sufficient: false, missing: '冰线默认多少秒' })),
      );
      return;
    }

    // 生成请求：回答里引用 [1]。
    state.answerRequests.push(payload);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (
      payload.tools?.some((tool) => tool.function.name === 'search_notes') &&
      !payload.messages.some((message) => message.role === 'tool')
    ) {
      const call = {
        id: 'call_retrieval',
        type: 'function',
        function: {
          name: 'search_notes',
          arguments: JSON.stringify({ query: user, mode: 'deep' }),
        },
      };
      response.end(
        JSON.stringify({
          choices: [
            {
              message: { role: 'assistant', content: null, tool_calls: [call] },
              finish_reason: 'tool_calls',
            },
          ],
        }),
      );
      return;
    }
    response.end(completion('握手依赖冰线装置控制超时[1]。'));
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { page, close } = await launchApp({
  prefix: 'zzai10-',
  seed(vault) {
    seedNote(vault, '协议.md', '# 握手\n\n霜见协议的握手依赖冰线装置控制超时。\n');
    seedNote(vault, '冰线.md', '# 冰线\n\n该装置默认三十秒后触发寒潮重置。\n');
    seedNote(vault, '无关一.md', '# 做饭\n\n今天煮了一锅汤。\n');
    seedNote(vault, '无关二.md', '# 天气\n\n明天有雨。\n');
    seedNote(vault, '无关三.md', '# 运动\n\n每周跑步三次。\n');
  },
});

try {
  await page.waitForSelector('.sidebar .row', { timeout: 20000 });
  await page.waitForTimeout(4000);

  // ---- 配一个指向假服务的 provider（回环 http 允许，且不需要 Key）----
  const saved = await page.evaluate(async (endpoint) => {
    return window.zz.ai.saveProvider({
      provider: {
        id: 'fake',
        label: '假服务',
        endpoint,
        model: 'fake-model',
        stream: false,
        timeout: 30,
      },
      key: '',
      sessionOnly: true,
    });
  }, `http://127.0.0.1:${port}/v1`);
  check('配置了指向假服务的 provider', saved.ok === true, JSON.stringify(saved).slice(0, 120));

  const ask = (question) =>
    page.evaluate(async (text) => window.zz.ai.ask({ question: text }), question);

  // ---- 1. 正常链路 ----
  const normal = await ask('霜见协议握手为什么超时');
  check('提问成功', normal.ok === true, JSON.stringify(normal).slice(0, 160));
  const data = normal.data;
  check('走了 answer 档', data?.mode === 'answer', data?.mode);
  check('回答带引用', /\[1\]/.test(data?.answer ?? ''), data?.answer);
  check('没有标记降级', data?.degraded === false);
  check('有出处', (data?.sources?.length ?? 0) > 0, `${data?.sources?.length} 条`);

  check('发出了判定请求', state.judgeRequests.length >= 1, `${state.judgeRequests.length} 次`);
  check(
    '判定请求 temperature 为 0',
    state.judgeRequests.every((payload) => payload.temperature === 0),
    state.judgeRequests.map((payload) => payload.temperature).join(','),
  );
  check(
    '判定请求用的是 judge_evidence 预设（带输出格式提示）',
    state.judgeRequests.every((payload) =>
      payload.messages.some((message) => message.content.includes('输出必须是合法 JSON')),
    ),
  );

  // ---- 2. 第 2 跳的判定请求带着第 1 跳选中的证据 ----
  const second = state.judgeRequests
    .map((payload) => payload.messages.find((message) => message.role === 'user')?.content ?? '')
    .find((user) => user.includes('已选1'));
  check('出现了带已选证据的第 2 跳判定', second !== undefined);
  check(
    '第 2 跳判定里有第 1 跳选中的桥接段原文',
    second?.includes('霜见协议的握手依赖冰线装置') === true,
  );
  check('第 2 跳判定里有上一轮的 missing', second?.includes('冰线默认多少秒') === true);
  check(
    '展开的检索过程里有第 2 跳',
    (data?.trace?.hops?.length ?? 0) >= 2,
    `${data?.trace?.hops?.length} 跳`,
  );

  // ---- 3. 判定服务不可用 → 降级并如实告知 ----
  state.judgeDown = true;
  const before = state.judgeRequests.length;
  const degraded = await ask('霜见协议握手为什么超时');
  check('判定挂了问答仍然返回', degraded.ok === true);
  check('标记了 degraded', degraded.data?.degraded === true, String(degraded.data?.degraded));
  // 熔断：这一次提问里判定请求最多发 1 次（第 1 次失败后不再请求）。
  const sent = state.judgeRequests.length - before;
  check('熔断：判定服务挂了只请求一次', sent === 1, `${sent} 次`);

  // 界面上要看得到降级提示。
  await page.keyboard.press('Meta+j');
  await page.waitForTimeout(1000);
  const dialog = page.locator('.ask-sidebar');
  await dialog.locator('.search textarea').fill('霜见协议握手为什么超时');
  await dialog.locator('.search textarea').press('Enter');
  await page.waitForTimeout(3500);
  const hint = await dialog
    .locator('.degraded')
    .innerText()
    .catch(() => '');
  check('界面显示证据判定未完成', hint.includes('未完成证据判定'), hint);

  await page.screenshot({ path: '/tmp/ai10-degraded.png' });

  // ---- 4. UI-08：右上角可见入口；左侧入口回归为笔记搜索。 ----
  await dialog.locator('.ask-header button.close').click();
  const entry = page.getByRole('button', { name: 'AI 助手', exact: true });
  check('右上角有可见 AI 入口', await entry.isVisible());
  check('左侧搜索入口仍可见', await page.locator('.sidebar-search').isVisible());
  state.judgeDown = false;
  const requestsBefore = state.answerRequests.length;
  await entry.click();
  await dialog.locator('[title="新建会话"]').click();
  await dialog.locator('.search textarea').fill('霜见协议握手为什么超时');
  await dialog.locator('.search textarea').press('Enter');
  await page.waitForSelector('.ask-sidebar .reply[data-status="done"] .answer', { timeout: 15000 });

  const panelTitle = await page.locator('.ask-sidebar h2').innerText();
  check('侧栏标题采用新会话的首问', panelTitle === '霜见协议握手为什么超时', panelTitle);
  const panelInput = await page.locator('.ask-sidebar .search textarea').inputValue();
  check('提交后追问输入框清空', panelInput === '', panelInput);
  const answerText = await page.locator('.ask-sidebar .answer').innerText();
  check('回答自动出现且带引用编号', answerText.includes('握手依赖冰线装置'), answerText);
  check('有可点的引用按钮', (await page.locator('.ask-sidebar .answer .cite').count()) >= 1);
  check(
    '助手先请求检索，再生成回答',
    state.answerRequests.length === requestsBefore + 2,
    `${state.answerRequests.length - requestsBefore} 次`,
  );
  check('提交后追问输入框已清空', (await dialog.locator('.search textarea').inputValue()) === '');

  await page.screenshot({ path: '/tmp/ai10-sidebar-ask.png' });
  await page.locator('.ask-sidebar .ask-header button.close').click();
  await page.waitForTimeout(400);

  // 回归：Cmd+J 保留当前会话，不自动重复提交。
  const beforeShortcut = state.answerRequests.length;
  await page.keyboard.press('Meta+j');
  await page.waitForSelector('.ask-sidebar', { timeout: 5000 });
  await page.waitForTimeout(800);
  const shortcutInput = await page.locator('.ask-sidebar .search textarea').inputValue();
  check('Cmd+J 恢复会话且追问输入框为空', shortcutInput === '', shortcutInput);
  check('Cmd+J 不自动提问', state.answerRequests.length === beforeShortcut);
  await page.keyboard.press('Escape');
} finally {
  await close();
  server.close();
}

console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-10 真实判定器通过');
