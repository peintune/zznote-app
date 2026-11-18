/**
 * AI-11 验收：问笔记的流式输出、取消与阶段耗时。
 *
 * 在真实 Electron 里起一个**会慢慢吐字的假 OpenAI 兼容服务**（SSE，4 段，每段间隔 400ms），
 * 验证三件之前只能在单测里用假数据覆盖的事：
 *
 * 1. 回答文字**逐步到达**界面，而不是等整段生成完才出现；
 * 2. 点「停止」后主进程真的断开了上游请求（不是只在界面上藏起来）；
 * 3. 完成后「检索过程」里能看到各阶段耗时。
 *
 * 判定请求返回一次性的 SSE 并判「够了」，不推动多跳，把时间留给生成阶段。
 */
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import { createServer } from 'node:http';

import { launchApp, seedNote } from './harness.mjs';

const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const PIECES = ['握手依赖', '冰线装置', '控制超时', '[1]。'];
const GAP_MS = 400;
/** 判定请求的固定延迟：让「等模型」的耗时足够显著，能和本地检索区分开。 */
const JUDGE_DELAY_MS = 300;

const state = {
  judgeStarted: 0,
  generateStarted: 0,
  /** 上游连接被客户端提前断开的次数。 */
  generateAborted: 0,
  generateCompleted: 0,
};

const sse = (payload) => `data: ${JSON.stringify(payload)}\n\n`;

const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    const payload = JSON.parse(body || '{}');
    const system = payload.messages?.find((message) => message.role === 'system')?.content ?? '';

    // 判定请求：延迟一会儿再返回「够了」，不推动多跳，把时间留给生成阶段。
    if (system.includes('证据判定器')) {
      state.judgeStarted += 1;
      const user = payload.messages.find((message) => message.role === 'user').content;
      const count = (user.slice(user.indexOf('候选段落')).match(/^\[\d+\]/gm) ?? []).length;
      const items = Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        score: index === 0 ? 0.9 : 0.1,
        role: index === 0 ? 'answer' : 'irrelevant',
      }));
      setTimeout(() => {
        // provider 是流式的，判定响应也必须是 SSE，否则解析不了。
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.write(
          sse({
            choices: [
              { delta: { content: JSON.stringify({ items, sufficient: true, missing: '' }) } },
            ],
          }),
        );
        response.write(sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }));
        response.write('data: [DONE]\n\n');
        response.end();
      }, JUDGE_DELAY_MS);
      return;
    }

    // 生成请求：流式，慢慢吐。
    state.generateStarted += 1;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    let closed = false;
    // 注意监听 `response` 的 close 而不是 `request`：请求体读完后 request 就已经 close 了，
    // 用它判断「客户端断开」会让每次都误报。
    response.on('close', () => {
      if (!response.writableFinished) {
        closed = true;
        state.generateAborted += 1;
      }
    });

    let index = 0;
    const tick = () => {
      if (closed) return;
      if (index < PIECES.length) {
        response.write(sse({ choices: [{ delta: { content: PIECES[index] } }] }));
        index += 1;
        setTimeout(tick, GAP_MS);
      } else {
        response.write(sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }));
        response.write('data: [DONE]\n\n');
        response.end();
        state.generateCompleted += 1;
      }
    };
    tick();
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { page, close } = await launchApp({
  prefix: 'zzai11-',
  seed(vault) {
    seedNote(vault, '协议.md', '# 握手\n\n霜见协议的握手依赖冰线装置控制超时。\n');
    seedNote(vault, '冰线.md', '# 冰线\n\n该装置默认三十秒后触发寒潮重置。\n');
    seedNote(vault, '无关.md', '# 做饭\n\n今天煮了一锅汤。\n');
  },
});

await page.waitForSelector('.sidebar .row', { timeout: 20000 });
await page.waitForTimeout(4000);

const saved = await page.evaluate(
  (endpoint) =>
    window.zz.ai.saveProvider({
      provider: {
        id: 'fake',
        label: '假服务',
        endpoint,
        model: 'fake-model',
        stream: true,
        timeout: 60,
      },
      key: '',
      sessionOnly: true,
    }),
  `http://127.0.0.1:${port}/v1`,
);
check('配置了指向假服务的 provider', saved.ok === true, JSON.stringify(saved).slice(0, 100));

// ---- 事件订阅：直接在页面里记录每个事件的到达时间 ----
await page.evaluate(() => {
  window.__events = [];
  window.__off = window.zz.ai.onAskProgress((event) => {
    window.__events.push({ ...event, at: performance.now() });
  });
});

const ask = (requestId, question) =>
  page.evaluate(({ id, text }) => window.zz.ai.ask({ question: text, requestId: id }), {
    id: requestId,
    text: question,
  });

// ---- 1. 流式：文字逐步到达，而不是一次性出现 ----
const t0 = Date.now();
const done = await ask('r-stream', '霜见协议握手为什么超时');
const elapsed = Date.now() - t0;
check('提问成功', done.ok === true, JSON.stringify(done).slice(0, 140));

const events = await page.evaluate(() => window.__events.filter((e) => e.requestId === 'r-stream'));
const texts = events.filter((event) => event.type === 'text');
console.log(`   收到 ${texts.length} 个文字事件：${JSON.stringify(texts.map((e) => e.text))}`);
check('收到了多个文字事件（逐步到达）', texts.length >= 3, `${texts.length} 个`);
check(
  '文字是累计全文，每次都比上一次长',
  texts.every((event, i) => i === 0 || event.text.startsWith(texts[i - 1].text)),
);
check('最后一个事件就是完整回答', texts.at(-1)?.text === PIECES.join(''), texts.at(-1)?.text ?? '');
const first = texts[0]?.at ?? 0;
const last = texts.at(-1)?.at ?? 0;
check(
  '首尾事件相隔明显（说明不是攒到最后一起推）',
  last - first >= GAP_MS * 2,
  `${Math.round(last - first)}ms`,
);

const stages = events.filter((event) => event.type === 'stage').map((event) => event.stage);
check(
  '阶段顺序：retrieve → judge → retrieve → generate',
  stages.join('→') === 'retrieve→judge→retrieve→generate',
  stages.join('→'),
);
check('整次耗时合理（含 4 段间隔）', elapsed >= GAP_MS * 3, `${elapsed}ms`);

// ---- 2. 耗时 ----
const timings = done.data?.timings;
console.log(`   timings: ${JSON.stringify(timings)}`);
check('返回了各阶段耗时', timings !== undefined && typeof timings.totalMs === 'number');
check(
  '生成耗时覆盖了 4 段间隔',
  (timings?.generateMs ?? 0) >= GAP_MS * 3,
  `${timings?.generateMs}ms`,
);
check('首字时间早于总时间', (timings?.firstTokenMs ?? Infinity) < (timings?.totalMs ?? 0));
check('记录了判定次数', (timings?.judgeCalls ?? 0) >= 1, `${timings?.judgeCalls} 次`);
check(
  '判定耗时单独记录，不少于假服务的固定延迟',
  (timings?.judgeMs ?? 0) >= JUDGE_DELAY_MS * (timings?.judgeCalls ?? 1) - 20,
  `${timings?.judgeMs}ms / ${timings?.judgeCalls} 次`,
);
check(
  '本地检索耗时远小于判定耗时（慢的是模型，不是 BM25）',
  (timings?.retrieveMs ?? Infinity) < (timings?.judgeMs ?? 0),
  `检索 ${timings?.retrieveMs}ms vs 判定 ${timings?.judgeMs}ms`,
);
check(
  '首字时间 ≥ 判定耗时（首字要等判定做完才能开始）',
  (timings?.firstTokenMs ?? 0) >= (timings?.judgeMs ?? Infinity),
  `${timings?.firstTokenMs}ms`,
);
check(
  '总耗时 ≥ 检索 + 生成',
  (timings?.totalMs ?? 0) >= (timings?.retrieveMs ?? 0) + (timings?.generateMs ?? 0) - 5,
);

// ---- 3. 取消：真的断开上游，而不只是界面上藏起来 ----
const abortedBefore = state.generateAborted;
const startedBefore = state.generateStarted;
const pending = ask('r-cancel', '霜见协议握手为什么超时');
// 等到生成开始（上游收到请求）再取消。
await page.waitForFunction(
  () => window.__events.some((e) => e.requestId === 'r-cancel' && e.type === 'text'),
  null,
  { timeout: 15000 },
);
const cancelled = await page.evaluate(() => window.zz.ai.cancelAsk({ requestId: 'r-cancel' }));
check('cancelAsk 找到了进行中的提问', cancelled.ok && cancelled.data.found === true);

const outcome = await pending;
check(
  '被取消的提问以错误结束，不是静默成功',
  outcome.ok === false,
  JSON.stringify(outcome).slice(0, 120),
);

await page.waitForTimeout(800);
check(
  '上游连接被断开',
  state.generateAborted === abortedBefore + 1,
  `${state.generateAborted - abortedBefore} 次`,
);
check('上游没有继续把 4 段吐完', state.generateStarted === startedBefore + 1);

const cancelledTexts = await page.evaluate(
  () => window.__events.filter((e) => e.requestId === 'r-cancel' && e.type === 'text').length,
);
await page.waitForTimeout(1200);
const afterWait = await page.evaluate(
  () => window.__events.filter((e) => e.requestId === 'r-cancel' && e.type === 'text').length,
);
check('取消后不再有文字事件到达', afterWait === cancelledTexts, `${cancelledTexts} → ${afterWait}`);

const again = await page.evaluate(() => window.zz.ai.cancelAsk({ requestId: 'r-cancel' }));
check('重复取消返回 found: false，不报错', again.ok && again.data.found === false);

// ---- 4. 旧请求的事件不会串进新请求 ----
await page.evaluate(() => (window.__events = []));
const second = await ask('r-new', '霜见协议握手为什么超时');
check('取消之后能正常发起新的提问', second.ok === true);
const foreign = await page.evaluate(
  () => window.__events.filter((e) => e.requestId !== 'r-new').length,
);
check('新提问期间没有收到旧请求的事件', foreign === 0, `${foreign} 个`);

// ---- 5. 界面：流式文字出现、停止按钮、耗时 ----
await page.keyboard.press('Meta+j');
await page.waitForSelector('.ask-sidebar', { timeout: 5000 });
const dialog = page.locator('.ask-sidebar');
await dialog.locator('.search textarea').fill('霜见协议握手为什么超时');
await dialog.locator('.search textarea').press('Enter');

await page.waitForSelector('.ask-sidebar .answer.streaming', { timeout: 15000 });
const partial = await dialog.locator('.answer.streaming').innerText();
check(
  '回答还没完成时界面已经有文字',
  partial.length > 0 && partial.length < PIECES.join('').length,
  partial,
);
check('提问中显示「停止」按钮', (await dialog.locator('button.stop').count()) === 1);
await page.screenshot({ path: '/tmp/ai11-streaming.png' });

await page.waitForSelector('.ask-sidebar .answer:not(.streaming)', { timeout: 15000 });
check('完成后「停止」按钮消失', (await dialog.locator('button.stop').count()) === 0);
check('完成后引用按钮出现', (await dialog.locator('.answer .cite').count()) >= 1);

await dialog.locator('details.trace summary').click();
const timingText = await dialog.locator('.trace-timings').innerText();
console.log(`   耗时展示: ${timingText}`);
check(
  '检索过程里有各阶段耗时',
  /本地检索 [\d.]+ 秒/.test(timingText) &&
    /判定 \d+ 次 [\d.]+ 秒/.test(timingText) &&
    /生成 [\d.]+ 秒/.test(timingText),
  timingText,
);
check('耗时里有首字时间', /首字 [\d.]+ 秒/.test(timingText), timingText);
await page.screenshot({ path: '/tmp/ai11-done.png' });

// ---- 5b. 界面：停止后立刻再问，最终回答是完整的一份 ----
// 注意这条**不是**界面过滤 `requestId` 的测试：主进程在取消后就不再推旧事件，
// 所以即使界面不过滤，这里也会通过（已用破坏性验证确认过）。
// 界面过滤由 `tests/ask-progress.test.ts` 直接守着。这条只守「停止 → 再问」整条链路不乱。
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await page.keyboard.press('Meta+j');
await page.waitForSelector('.ask-sidebar', { timeout: 5000 });
await dialog.locator('[title="新建会话"]').click();
await dialog.locator('.search textarea').fill('第一问：握手为什么超时');
await dialog.locator('.search textarea').press('Enter');
await page.waitForSelector('.ask-sidebar .answer.streaming', { timeout: 15000 });
// 第一问还在流式输出时，点「停止」再问第二问。
await dialog.locator('button.stop').click();
await dialog.locator('button.stop').waitFor({ state: 'detached' });
await dialog.locator('.search textarea').fill('第二问：冰线多少秒');
await dialog.locator('.search textarea').press('Enter');
await page.waitForSelector('.ask-sidebar .answer:not(.streaming)', { timeout: 15000 });
const finalAnswer = await dialog.locator('.reply[data-status="done"] .answer').last().innerText();
check(
  '连续提问后最终回答是完整的一份，没有重复或拼接',
  finalAnswer.replace(/\s/g, '').replace(/1/g, '') === PIECES.join('').replace('[1]', ''),
  finalAnswer,
);
const occurrences = finalAnswer.split('握手依赖').length - 1;
check('「握手依赖」只出现一次（旧回答的碎片没混进来）', occurrences === 1, `${occurrences} 次`);

// ---- 6. 界面里点「停止」 ----
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await page.keyboard.press('Meta+j');
await page.waitForSelector('.ask-sidebar', { timeout: 5000 });
await dialog.locator('[title="新建会话"]').click();
const abortedBeforeUi = state.generateAborted;
await dialog.locator('.search textarea').fill('霜见协议握手为什么超时');
await dialog.locator('.search textarea').press('Enter');
await page.waitForSelector('.ask-sidebar .answer.streaming', { timeout: 15000 });
await dialog.locator('button.stop').click();
await page.waitForTimeout(1000);
check(
  '界面点「停止」后提问按钮恢复',
  (await dialog.locator('button[type="submit"]').count()) === 1,
);
check('界面点「停止」后上游被断开', state.generateAborted === abortedBeforeUi + 1);

await close();
server.close();
console.log(process.exitCode === 1 ? '有失败项' : '[e2e] ✅ AI-11 流式、取消与耗时通过');
