// AI-15：用真实 Electron、索引与 SQLite 验证问答侧栏的会话生命周期。
/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

import { launchApp, seedNote } from './harness.mjs';

const question = '霜见协议的握手超时是多少';
const followUp = '它超时后会怎样？';
const rewritten = '霜见协议握手超时后会怎样';
const secondQuestion = '霜见协议的恢复窗口是多少';
const renamed = '<b>值班记录</b>';
const firstAnswer = '握手超时为三十秒。';
const source = '值班/霜见协议.md';
const requests = { judge: [], rewrite: [], answer: [] };
let aborted = 0;

function send(response, text) {
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
}

function end(response) {
  response.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
  response.end('data: [DONE]\n\n');
}

const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { messages } = JSON.parse(body);
  const user = messages.at(-1).content;
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });

  if (messages[0].content.includes('证据判定器')) {
    requests.judge.push(user);
    const count = (user.slice(user.indexOf('候选段落')).match(/^\[\d+\]/gm) ?? []).length;
    const items = Array.from({ length: count }, (_, index) => ({
      id: index + 1,
      score: 0.95,
      role: 'answer',
    }));
    send(response, JSON.stringify({ items, sufficient: true, missing: '' }));
    end(response);
    return;
  }

  if (messages[0].content.includes('改写成可直接检索的独立问题')) {
    requests.rewrite.push(messages);
    send(response, rewritten);
    end(response);
    return;
  }

  requests.answer.push(messages);
  if (user.includes('测试停止')) {
    send(response, '尚未完成的文字 [1]');
    const timer = setTimeout(() => end(response), 8000);
    response.on('close', () => {
      clearTimeout(timer);
      if (!response.writableFinished) aborted += 1;
    });
    return;
  }

  send(response, user.includes(question) ? firstAnswer : '超时后进入恢复窗口。');
  send(response, '[1]');
  end(response);
});

async function restart({ work, vault }) {
  const require = createRequire(import.meta.url);
  const desktop = fileURLToPath(new URL('../..', import.meta.url));
  const env = {
    ...process.env,
    ZZNOTE_E2E: '1',
    ZZNOTE_USER_DATA: path.join(work, 'userData'),
    ZZNOTE_VAULT_ROOT: vault,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    executablePath: require('electron'),
    args: [desktop, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    cwd: desktop,
    env,
  });
}

const viewport = (app, width) =>
  app.evaluate(
    ({ BrowserWindow }, size) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().includes('view=capture'))
        .setSize(size, 680),
    width,
  );

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let running;
let app;
try {
  running = await launchApp({
    prefix: 'zzai15-',
    seed(vault) {
      seedNote(
        vault,
        source,
        '# 霜见协议\n\n霜见协议握手超时为三十秒。超时后重置，并进入一分钟恢复窗口。\n',
      );
    },
  });
  ({ app } = running);
  const { page } = running;
  await page.getByRole('button', { name: 'AI 助手', exact: true }).waitFor();
  await page.waitForFunction(
    async (text) => {
      const result = await window.zz.ai.ask({ question: text, forceSearch: true });
      return result.ok && result.data.sources.length > 0;
    },
    question,
    { polling: 150, timeout: 20000 },
  );

  const saved = await page.evaluate(
    (endpoint) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'ai15-fake',
          label: '测试服务',
          endpoint,
          model: 'fake-model',
          stream: true,
          timeout: 30,
        },
        key: '',
        sessionOnly: true,
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(saved.ok, true, JSON.stringify(saved));

  const aside = page.locator('.ask-sidebar');
  const input = aside.locator('.search textarea');
  const completed = aside.locator('.reply[data-status="done"]');
  const list = () => page.evaluate(() => window.zz.ai.conversation.list({}));
  const history = aside.getByRole('button', { name: '问答历史', exact: true });
  await page.keyboard.press('Meta+j');
  await aside.waitFor();
  await page.waitForFunction(() => document.activeElement.matches('.ask-sidebar .search textarea'));
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(
    await aside.evaluate((element) => element.previousElementSibling?.matches('main.main')),
    true,
  );
  await page.keyboard.press('Meta+j');
  await aside.waitFor({ state: 'hidden' });

  // 左侧入口开新会话并自动提交。引用点开笔记后可继续在同一会话提问。
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await input.fill(question);
  await input.press('Enter');
  await completed.first().locator('.cite').click();
  await page.locator('.tabbar .tab.active', { hasText: '霜见协议' }).waitFor();
  assert.equal(await aside.isVisible(), true);
  assert.equal(requests.rewrite.length, 0);
  assert.equal((await list()).data.length, 1);
  const first = (await list()).data[0];

  await aside.locator('.scope-trigger').click();
  await aside.locator('.scope-bar .choice', { hasText: '只问这一篇' }).click();
  await input.fill(followUp);
  await input.press('Enter');
  await completed.nth(1).locator('.cite').waitFor();
  assert.equal(requests.rewrite.length, 1);
  assert.ok(requests.judge.at(-1).includes(rewritten));
  const secondPrompt = requests.answer.at(-1);
  assert.equal(secondPrompt[1].content, question);
  assert.equal(secondPrompt[2].content, firstAnswer);
  assert.ok(secondPrompt.at(-1).content.includes(followUp));
  assert.equal((await list()).data[0].id, first.id);
  assert.equal((await list()).data[0].messageCount, 4);

  // 在有引用字样的流式正文里，只有文本。停止后行仍在，下次可继续提问。
  await input.fill('霜见协议握手超时测试停止');
  await input.press('Enter');
  const streaming = aside.locator('.answer.streaming');
  await streaming.waitFor();
  assert.equal(await streaming.locator('.cite').count(), 0);
  await aside.getByRole('button', { name: '停止', exact: true }).click();
  await aside.locator('.reply[data-status="cancelled"]', { hasText: '已停止' }).waitFor();
  assert.equal(aborted, 1);
  assert.equal((await list()).data[0].messageCount, 6);

  await aside.locator('[title="新建会话"]').click();
  await input.fill(secondQuestion);
  await input.press('Enter');
  await completed.first().locator('.cite').waitFor();
  const summaries = (await list()).data;
  assert.equal(summaries.length, 2);
  assert.notEqual(summaries[0].id, first.id);
  const second = summaries[0];

  // 切回旧会话会恢复它自己的范围。重命名文本按原样展示。
  await history.click();
  await aside.locator('.history-title', { hasText: question }).click();
  await aside.locator('.reply[data-status="cancelled"]').waitFor();
  await aside.locator('.scope-trigger').click();
  assert.equal(await aside.locator('input[name="ask-scope"][value="file"]').isChecked(), true);
  await aside.locator('.scope-trigger').click();
  await history.click();
  await aside
    .locator('.history-row', { hasText: question })
    .getByRole('button', { name: '重命名会话' })
    .click();
  const renameDialog = page.getByRole('dialog', { name: '重命名会话' });
  await renameDialog.getByRole('textbox', { name: '会话名称' }).fill(renamed);
  await renameDialog.getByRole('button', { name: '保存', exact: true }).click();
  const heading = aside.locator('.ask-header h2', { hasText: renamed });
  await heading.waitFor();
  assert.equal(await heading.locator('b').count(), 0);
  await history.click();

  // 正常窗口两栏并存，窄窗临时收起大纲，编辑区保留可用宽度。
  await viewport(app, 1280);
  await page.waitForFunction(() => window.innerWidth === 1280);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const handle = aside.getByRole('separator', { name: '调整问答栏宽度' });
  const grip = await handle.boundingBox();
  await page.mouse.move(grip.x + 2, grip.y + 16);
  await page.mouse.down();
  await page.mouse.move(grip.x - 38, grip.y + 16, { steps: 4 });
  await page.mouse.up();
  const wideWidth = Math.round((await aside.boundingBox()).width);
  assert.equal(wideWidth, 420);
  await page.getByTitle('显示/隐藏右侧面板', { exact: true }).click();
  await page.locator('.main .panel').waitFor();
  await page.screenshot({ path: '/tmp/ai15-wide.png' });

  await viewport(app, 780);
  await page.locator('.main .panel').waitFor({ state: 'hidden' });
  const narrowSize = await aside.evaluate((element) => ({
    ask: element.getBoundingClientRect().width,
    editor: document.querySelector('.main .content').getBoundingClientRect().width,
    window: window.innerWidth,
  }));
  assert.ok(narrowSize.editor >= 180);
  assert.ok(narrowSize.ask <= narrowSize.window / 2);
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('zznote.ui')).panelVisible),
    true,
  );
  await page.screenshot({ path: '/tmp/ai15-narrow.png' });
  await viewport(app, 1280);
  await page.locator('.main .panel').waitFor();
  assert.equal(Math.round((await aside.boundingBox()).width), wideWidth);

  // 重启后保留侧栏偏好与历史。确认前后分别校验删除结果。
  await app.close();
  app = await restart(running);
  const reopened = await app.firstWindow();
  const reopenedAside = reopened.locator('.ask-sidebar');
  await reopenedAside.waitFor();
  assert.equal(Math.round((await reopenedAside.boundingBox()).width), wideWidth);
  await reopenedAside.getByRole('button', { name: '问答历史', exact: true }).click();
  await reopenedAside.locator('.history-title', { hasText: renamed }).waitFor();
  await reopenedAside.locator('.history-title', { hasText: second.title }).waitFor();

  await reopenedAside
    .locator('.history-row', { hasText: renamed })
    .getByRole('button', { name: '删除会话' })
    .click();
  let deletion = reopened.getByRole('dialog', { name: '删除会话' });
  await deletion.getByRole('button', { name: '取消' }).click();
  await reopenedAside.locator('.history-title', { hasText: renamed }).waitFor();
  await reopenedAside
    .locator('.history-row', { hasText: renamed })
    .getByRole('button', { name: '删除会话' })
    .click();
  deletion = reopened.getByRole('dialog', { name: '删除会话' });
  await deletion.getByRole('button', { name: '删除会话', exact: true }).click();
  await reopenedAside.locator('.history-title', { hasText: renamed }).waitFor({ state: 'hidden' });

  await reopenedAside.getByRole('button', { name: '清空问答历史' }).click();
  await reopened
    .getByRole('dialog', { name: '清空问答历史' })
    .getByRole('button', { name: '清空问答历史', exact: true })
    .click();
  await reopenedAside.getByText('还没有保存的会话').waitFor();
  assert.deepEqual(await reopened.evaluate(() => window.zz.ai.conversation.list({})), {
    ok: true,
    data: [],
  });

  console.log('[e2e] ✅ AI-15 会话、追问、停止、引用、历史、重启与窄窗通过');
} finally {
  try {
    await app?.close();
  } finally {
    server.close();
    if (running) rmSync(running.work, { recursive: true, force: true });
  }
}
