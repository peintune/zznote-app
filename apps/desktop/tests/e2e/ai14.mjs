/**
 * AI-14 验收：判定走 JEV（`/systemone`），回答走对话模型（`/chat/completions`）。
 *
 * 在真实 Electron 里起一个假网关，按**路径**分流，让问笔记走完整链路。
 * 要验证的不是 JEV 判得准不准，而是三件只有真实进程里才暴露得出来的事：
 *
 * 1. 请求打到了对的路径：判定 → `/systemone`，回答 → `/chat/completions`，**不串**；
 * 2. 在设置页里能添加第二个服务，且**不覆盖第一个**（此前新建草稿 id 恒为 `default`）；
 * 3. 判定服务不可用时仍然出回答，并标记降级；只配了判定服务时不会去「回答」。
 *
 * 另外验证两条边界：密钥不出现在任何回读里；连接测试只发内置样例，不含笔记内容。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import { createServer } from 'node:http';

import { launchApp, seedNote } from './harness.mjs';

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const JEV_KEY = 'jev-key-should-never-leak-5c1d';
const CHAT_KEY = 'chat-key-should-never-leak-8e2f';

const state = {
  /** 判定网关是否返回 500。 */
  judgeDown: false,
  /** 判定网关是否对 `noul` 返回越界值（模拟接口约定被破坏）。 */
  judgeBroken: false,
  systemone: [], // { auth, body }
  chat: [], // { auth, body }
};

const server = createServer((request, response) => {
  let raw = '';
  request.on('data', (chunk) => (raw += chunk));
  request.on('end', () => {
    const body = JSON.parse(raw || '{}');
    const auth = request.headers.authorization ?? '';

    if (request.url === '/v1/systemone') {
      state.systemone.push({ auth, body });
      if (state.judgeDown) {
        response.writeHead(500, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'upstream down' } }));
        return;
      }
      // 含「握手」或「冰线」的候选高分，其余低分；按键返回，故意倒序：验证按键取而非按序取。
      const candidates = JSON.parse(body.state).candidates;
      const keys = Object.keys(candidates).reverse();
      const answers = {};
      for (const key of keys) {
        const text = candidates[key];
        // 「复位键」是连接测试内置样例里相关那条的特征词（`SYSTEMONE_PROBE`）。
        const hit = text.includes('握手') || text.includes('冰线') || text.includes('复位键');
        answers[key] = { type: 'noul', noul: state.judgeBroken ? 1.7 : hit ? 0.9 : 0.05 };
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ answers }));
      return;
    }

    if (request.url === '/v1/chat/completions') {
      state.chat.push({ auth, body });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [
            {
              message: { role: 'assistant', content: '握手依赖冰线装置控制超时[1]。' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        }),
      );
      return;
    }

    response.writeHead(404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'route not exist', url: request.url } }));
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/v1`;

const { page, close } = await launchApp({
  prefix: 'zzai14-',
  seed(vault) {
    seedNote(vault, '协议.md', '# 握手\n\n霜见协议的握手依赖冰线装置控制超时。\n');
    seedNote(vault, '冰线.md', '# 冰线\n\n冰线装置默认三十秒后触发寒潮重置。\n');
    seedNote(vault, '无关一.md', '# 做饭\n\n今天煮了一锅汤。\n');
    seedNote(vault, '无关二.md', '# 天气\n\n明天有雨。\n');
    seedNote(vault, '无关三.md', '# 运动\n\n每周跑步三次。\n');
  },
});

try {
  await page.waitForSelector('.sidebar .row', { timeout: 20000 });
  await page.waitForTimeout(4000);

  const save = (provider, key) =>
    page.evaluate(
      async ({ provider, key }) => window.zz.ai.saveProvider({ provider, key, sessionOnly: true }),
      { provider, key },
    );
  const settings = () => page.evaluate(async () => (await window.zz.ai.getSettings({})).data);
  const ask = (question) =>
    page.evaluate(async (text) => window.zz.ai.ask({ question: text }), question);

  // ---- 0. 只配判定服务：不能去「回答」----
  const onlyJev = await save(
    {
      id: 'jev',
      label: 'JEV',
      endpoint: base,
      model: 'jev-1.14',
      stream: false,
      timeout: 30,
      kind: 'systemone',
    },
    JEV_KEY,
  );
  check('保存判定服务成功', onlyJev.ok === true, JSON.stringify(onlyJev).slice(0, 120));
  const statusOnlyJev = await page.evaluate(async () => (await window.zz.ai.status({})).data);
  check(
    '只配判定服务仍有默认内置 AI',
    statusOnlyJev.configured === true,
    JSON.stringify(statusOnlyJev),
  );
  const unsigned = await ask('霜见协议握手为什么超时');
  check('默认内置 AI 未登录时返回登录引导', unsigned.error?.code === 'ZZ_AI_SIGNIN_REQUIRED');
  const searchOnly = await page.evaluate(() =>
    window.zz.ai.ask({ question: '霜见协议握手为什么超时', forceSearch: true }),
  );
  check('显式本地检索不受登录限制', searchOnly.data?.mode === 'search', searchOnly.data?.mode);
  check(
    '纯检索档没有向判定服务或聊天服务发请求',
    state.systemone.length === 0 && state.chat.length === 0,
    `systemone=${state.systemone.length} chat=${state.chat.length}`,
  );

  // ---- 1. 再配对话服务：两个服务共存，且不互相覆盖 ----
  const chatSaved = await save(
    {
      id: 'chat',
      label: 'DeepSeek',
      endpoint: base,
      model: 'deepseek-v4.1-flash',
      stream: false,
      timeout: 30,
    },
    CHAT_KEY,
  );
  check('保存对话服务成功', chatSaved.ok === true, JSON.stringify(chatSaved).slice(0, 120));

  const cfg = await settings();
  check(
    '两个服务共存',
    cfg.providers.length === 2 &&
      cfg.providers.some((item) => item.id === 'jev' && item.kind === 'systemone') &&
      cfg.providers.some((item) => item.id === 'chat' && item.kind === 'chat'),
    cfg.providers.map((item) => `${item.id}:${item.kind}`).join(', '),
  );
  check(
    '路由：回答走对话服务，判定走判定服务',
    cfg.routing.chat === 'chat' && cfg.routing.judge === 'jev',
    JSON.stringify(cfg.routing),
  );
  check('判定服务强制非流式', cfg.providers.find((item) => item.id === 'jev')?.stream === false);

  // ---- 2. 密钥只进不出 ----
  const rawSettings = JSON.stringify(cfg);
  check(
    'getSettings 不含任何密钥',
    !rawSettings.includes(JEV_KEY) && !rawSettings.includes(CHAT_KEY),
  );
  const fields = Object.keys(cfg.providers[0] ?? {}).sort();
  check(
    'provider 字段清单精确匹配（多一个都是泄露面）',
    fields.join(',') === 'endpoint,hasKey,id,kind,label,model,stream,timeout',
    fields.join(','),
  );

  // ---- 3. 路由规则：判定服务只能给 judge ----
  const bad = await page.evaluate(async () =>
    window.zz.ai.setRouting({ routing: { chat: 'jev' } }),
  );
  check('判定服务不能被设为回答服务', bad.ok === false, JSON.stringify(bad).slice(0, 160));
  const afterBad = await settings();
  check('被拒绝后路由不变', afterBad.routing.chat === 'chat');

  // ---- 4. 连接测试：只发内置样例 ----
  const probe = await page.evaluate(async () => window.zz.ai.testProvider({ id: 'jev' }));
  check(
    '连接测试通过',
    probe.ok === true && probe.data?.ok === true,
    JSON.stringify(probe).slice(0, 200),
  );
  const probeBody = state.systemone.at(-1)?.body;
  const probeState = JSON.parse(probeBody?.state ?? '{}');
  check(
    '连接测试只发内置样例，不含笔记内容',
    !JSON.stringify(probeBody).includes('握手') && !JSON.stringify(probeBody).includes('冰线'),
    String(probeState.business_action),
  );
  const probeChat = await page.evaluate(async () => window.zz.ai.testProvider({ id: 'chat' }));
  check('对话服务不支持连接测试', probeChat.ok === false, JSON.stringify(probeChat).slice(0, 120));

  // ---- 5. 正常提问：路径不串 ----
  state.systemone.length = 0;
  state.chat.length = 0;
  const normal = await ask('霜见协议握手为什么超时');
  check('提问成功', normal.ok === true, JSON.stringify(normal).slice(0, 160));
  check('走了 answer 档', normal.data?.mode === 'answer', normal.data?.mode);
  check('回答带引用', /\[1\]/.test(normal.data?.answer ?? ''), normal.data?.answer);
  check('没有标记降级', normal.data?.degraded === false);

  check('判定请求打到了 /systemone', state.systemone.length >= 1, `${state.systemone.length} 次`);
  check('回答请求打到了 /chat/completions', state.chat.length === 1, `${state.chat.length} 次`);
  check(
    '判定请求用判定服务的密钥，回答请求用对话服务的密钥（不串）',
    state.systemone.every((item) => item.auth === `Bearer ${JEV_KEY}`) &&
      state.chat.every((item) => item.auth === `Bearer ${CHAT_KEY}`),
  );
  check(
    '判定请求带的是判定模型名',
    state.systemone.every((item) => item.body.model === 'jev-1.14'),
  );
  check(
    '回答请求带的是对话模型名',
    state.chat.every((item) => item.body.model === 'deepseek-v4.1-flash'),
  );
  check(
    '回答请求里没有判定接口的字段，判定请求里没有聊天字段',
    state.chat.every((item) => item.body.messages && !item.body.questions) &&
      state.systemone.every((item) => item.body.questions && !item.body.messages),
  );
  const first = state.systemone[0]?.body;
  const firstQuestions = Object.keys(first?.questions ?? {});
  check(
    '判定请求：每个候选一个 noul 问题',
    firstQuestions.length > 0 &&
      firstQuestions.every((key) => first.questions[key].type === 'noul'),
    `${firstQuestions.length} 个候选`,
  );
  check(
    '回答里只有高于门槛的证据（无关笔记没混进来）',
    (normal.data?.sources ?? []).every((source) => !source.path.startsWith('无关')),
    (normal.data?.sources ?? []).map((source) => source.path).join(', '),
  );
  check(
    '问题与候选正文在 state 里（判定请求带了检索出的段落）',
    first && JSON.parse(first.state).business_action.includes('握手'),
  );

  // ---- 6. 判定网关挂了：降级并如实告知，且只请求一次（熔断）----
  state.judgeDown = true;
  state.systemone.length = 0;
  state.chat.length = 0;
  const down = await ask('霜见协议握手为什么超时');
  check('判定挂了问答仍然返回', down.ok === true);
  check('标记了 degraded', down.data?.degraded === true, String(down.data?.degraded));
  check(
    '熔断：判定网关挂了只请求一次',
    state.systemone.length === 1,
    `${state.systemone.length} 次`,
  );
  check('降级后仍用对话服务生成回答', state.chat.length === 1, `${state.chat.length} 次`);

  // ---- 7. 判定网关违反约定（分数越界）：按失败处理，不当成正常分数 ----
  state.judgeDown = false;
  state.judgeBroken = true;
  const broken = await ask('霜见协议握手为什么超时');
  check('接口返回越界分数时问答仍然返回', broken.ok === true);
  check(
    '越界分数被识别为失败并降级',
    broken.data?.degraded === true,
    String(broken.data?.degraded),
  );
  state.judgeBroken = false;

  // ---- 8. 界面：设置页能添加第二个服务，且不覆盖第一个 ----
  await page.keyboard.press('Meta+,');
  await page.waitForTimeout(1200);
  await page.locator('.nav-item', { hasText: 'AI 服务' }).click();
  await page.waitForTimeout(800);

  const itemCount = await page.locator('.ai-settings .item').count();
  check('设置页列出两个服务', itemCount === 2, `${itemCount} 个`);
  check('判定服务有「判定」标记', (await page.locator('.ai-settings .item-badge').count()) === 1);
  check(
    '只有判定服务有「测试连接」按钮',
    (await page.locator('.ai-settings .item-actions button', { hasText: '测试连接' }).count()) ===
      1,
  );
  const addButtons = await page.locator('.ai-settings .add').allInnerTexts();
  check(
    '有两个添加入口（对话 / 判定）',
    addButtons.length === 2 && addButtons.some((text) => text.includes('JEV')),
    addButtons.join(' | '),
  );

  // 点「添加判定服务」：地址是空的（不内置网关地址），类型只读。
  await page.locator('.ai-settings .add', { hasText: 'JEV' }).click();
  await page.waitForTimeout(300);
  const formEndpoint = await page.locator('.form .field input').nth(2).inputValue();
  check(
    '新建判定服务的地址为空（不内置任何网关地址）',
    formEndpoint === '',
    JSON.stringify(formEndpoint),
  );
  const formModel = await page.locator('.form .field input').nth(3).inputValue();
  check('模型名预填 jev-1.14', formModel === 'jev-1.14', formModel);
  const kindInput = page.locator('.form .field input').first();
  check('服务类型输入框是只读（禁用）的', await kindInput.isDisabled());
  const kindText = await kindInput.inputValue();
  check('类型显示为「判定模型（JEV）」', kindText.includes('JEV'), kindText);

  // 填地址并保存（走真实 UI 路径），验证第三个服务有新 id、前两个都还在。
  await page.locator('.form .field input').nth(2).fill(base);
  await page.locator('.form input[type="password"]').fill(JEV_KEY);
  await page
    .locator('.form .check input[type="checkbox"]')
    .check()
    .catch(() => undefined);
  await page.locator('.form .primary').click();
  await page.waitForTimeout(1200);
  const afterUi = await settings();
  check(
    '界面添加后有 3 个服务，原来两个都在（没被覆盖）',
    afterUi.providers.length === 3 &&
      afterUi.providers.some((item) => item.id === 'chat') &&
      afterUi.providers.some((item) => item.id === 'jev'),
    afterUi.providers.map((item) => item.id).join(', '),
  );
  check('新服务的 id 与已有的不同', new Set(afterUi.providers.map((item) => item.id)).size === 3);
  check('新增判定服务没有抢走已选的 judge', afterUi.routing.judge === 'jev', afterUi.routing.judge);

  // 路由下拉：补全里没有判定服务，证据判定里有。
  await page.locator('.advanced-toggle').click();
  await page.waitForTimeout(300);
  const selects = page.locator('.advanced select');
  const judgeOptions = await selects.nth(0).locator('option').allInnerTexts();
  const completeOptions = await selects.nth(1).locator('option').allInnerTexts();
  check(
    '「证据判定」下拉里有判定服务',
    judgeOptions.some((text) => text.includes('JEV')),
    judgeOptions.join(' | '),
  );
  check(
    '「补全」下拉里没有判定服务',
    !completeOptions.some((text) => text.includes('JEV')),
    completeOptions.join(' | '),
  );

  // 界面上点「测试连接」。
  await page.locator('.ai-settings .item-actions button', { hasText: '测试连接' }).first().click();
  await page.waitForSelector('.ai-settings .probe', { timeout: 10000 });
  const probeText = await page.locator('.ai-settings .probe').first().innerText();
  check('界面显示连接测试结果', probeText.includes('连接正常'), probeText);
  check(
    '整个设置区块不含任何密钥明文',
    !(await page.locator('.ai-settings').innerText()).includes('should-never-leak'),
  );
  await page.screenshot({ path: '/tmp/ai14-settings.png' });

  // ---- 9. 删除判定服务：judge 回到对话服务 ----
  await page.evaluate(async () => {
    await window.zz.ai.removeProvider({ id: 'jev' });
  });
  const afterRemove = await settings();
  const remainingJev = afterRemove.providers.filter((item) => item.kind === 'systemone');
  const judgeTarget = afterRemove.providers.find((item) => item.id === afterRemove.routing.judge);
  check(
    '删除后 judge 指向一个存在的服务',
    judgeTarget !== undefined,
    `judge=${afterRemove.routing.judge}, 剩余判定服务 ${remainingJev.length} 个`,
  );
} finally {
  await close();
  server.close();
}

console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-14 判定服务通过');
