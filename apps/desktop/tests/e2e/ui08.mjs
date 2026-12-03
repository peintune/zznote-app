// UI-08: themes, header entry, real retrieval and keyboard behavior.
/* eslint-disable no-undef -- page.evaluate browser globals */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { launchApp, seedNote } from './harness.mjs';
let releaseJudge;
const gate = new Promise((resolve) => (releaseJudge = resolve));
let generated = 0;
const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const payload = JSON.parse(body);
  const system = payload.messages[0].content;
  const user = payload.messages.at(-1).content;
  const send = (content) =>
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  const end = () => {
    response.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
    response.end('data: [DONE]\n\n');
  };
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  if (system.includes('证据判定器')) {
    await gate;
    const count = (user.slice(user.indexOf('候选段落')).match(/^\[\d+\]/gm) ?? []).length;
    send(
      JSON.stringify({
        items: Array.from({ length: count }, (_, i) => ({
          id: i + 1,
          score: 0.95,
          role: 'answer',
        })),
        sufficient: true,
        missing: '',
      }),
    );
    end();
  } else if (payload.tools?.length && payload.messages.at(-1).role !== 'tool') {
    const call = {
      index: 0,
      id: 'cache_notes',
      type: 'function',
      function: {
        name: 'search_notes',
        arguments: JSON.stringify({ query: '缓存有效期', mode: 'deep' }),
      },
    };
    response.write(
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] }, finish_reason: 'tool_calls' }] })}\n\n`,
    );
    response.end('data: [DONE]\n\n');
  } else {
    generated += 1;
    send('缓存有效期为三十秒');
    const timer = setTimeout(() => {
      send('，到期后自动刷新。[1]');
      end();
    }, 900);
    response.on('close', () => clearTimeout(timer));
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { page, app, close } = await launchApp({
  prefix: 'zzui08-',
  seed(vault) {
    seedNote(vault, '产品设计/缓存配置.md', '# 缓存配置\n\n缓存有效期为三十秒，到期后自动刷新。');
    seedNote(vault, '产品设计/缓存备忘.md', '# 缓存备忘\n\n缓存有效期可通过配置项设置。');
  },
});
try {
  const toggle = page.getByRole('button', { name: 'AI 助手', exact: true });
  await toggle.waitFor({ timeout: 3000 });
  await page.waitForSelector('.sidebar .row');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.colorTheme), 'graphite');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await page.locator('[data-path="产品设计"]').click();
  await page.locator('[data-path="产品设计/缓存配置.md"]').click();
  await page.waitForSelector('.tiptap-content');
  const saved = await page.evaluate(
    (endpoint) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'ui08-fake',
          label: 'UI08',
          endpoint,
          model: 'fake',
          stream: true,
          timeout: 30,
        },
        key: '',
        sessionOnly: true,
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(saved.ok, true);
  await page.keyboard.press('Meta+,');
  assert.equal(await page.locator('.theme-option').count(), 5);
  for (const id of ['celadon', 'vermilion', 'graphite', 'cobalt', 'lilac']) {
    await page.locator(`.theme-option[data-color="${id}"]`).click();
    await page.waitForFunction(
      (value) => document.documentElement.dataset.colorTheme === value,
      id,
    );
    assert.equal(
      await page.locator(`.theme-option[data-color="${id}"]`).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.theme),
      id === 'graphite' ? 'dark' : 'light',
    );
    await page.screenshot({ path: `/tmp/ui08-settings-${id}.png` });
    await page.getByRole('button', { name: '返回', exact: true }).click();
    await toggle.click();
    await page.locator('.ask-sidebar').waitFor();
    await page.screenshot({ path: `/tmp/ui08-workspace-${id}.png` });
    await toggle.click();
    await page.keyboard.press('Meta+,');
  }
  console.log('[ui08] five themes rendered');
  await page.locator('.theme-option[data-color="lilac"]').click();
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await page.reload();
  await page.waitForSelector('.sidebar .row');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.colorTheme), 'lilac');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await page.keyboard.press('Meta+,');
  await page.locator('.theme-option[data-color="celadon"]').click();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.locator('.sidebar-search').click();
  await page.locator('.backdrop .input').waitFor();
  await page.keyboard.press('Escape');
  await toggle.click();
  const aside = page.locator('.ask-sidebar');
  const input = aside.locator('.search textarea');
  assert.equal(await aside.locator('.scope-bar').count(), 0);
  await aside.locator('.scope-trigger').click();
  await aside.locator('.scope-bar').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await aside.isVisible(), true);
  console.log('[ui08] search and scope ready');
  await input.fill('第一行');
  await input.press('Shift+Enter');
  assert.equal(await input.inputValue(), '第一行\n');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  assert.equal(await aside.locator('.question').count(), 0);

  await toggle.click();
  await toggle.click();
  console.log('[ui08] submitting question');
  await input.fill('缓存有效期如何配置');
  await input.press('Enter');
  await aside.locator('.retrieval-file', { hasText: '缓存配置.md' }).waitFor({ timeout: 15000 });
  assert.equal(generated, 0, '候选文件必须在判定等待期间可见');
  await page.screenshot({ path: '/tmp/ui08-live-retrieval.png' });
  releaseJudge();
  await aside.locator('.answer.streaming').waitFor();
  await aside.locator('.reply[data-status="done"] .cite').waitFor();
  await aside.locator('.live-retrieval summary').click();
  assert.ok((await aside.locator('.live-retrieval').innerText()).includes('缓存配置.md'));
  await input.fill('缓存有效期如何配置');
  await input.press('Enter');
  await aside.locator('.answer.streaming').waitFor();
  await aside.getByRole('button', { name: '停止', exact: true }).click();
  await aside.getByRole('button', { name: '继续任务' }).waitFor();
  assert.equal(await aside.locator('.reply[data-status="done"]').count(), 1);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().includes('view=capture'))
      .setSize(780, 680),
  );
  await page.waitForFunction(() => window.innerWidth === 780);
  await page.locator('.zz-sidebar').waitFor({ state: 'hidden' });
  const geometry = await page.evaluate(() => ({
    editor: document.querySelector('.main').getBoundingClientRect().width,
    ai: document.querySelector('.ask-sidebar').getBoundingClientRect().width,
  }));
  assert.ok(geometry.editor >= 360);
  assert.equal(await page.locator('.zz-sidebar').isVisible(), false);
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('zznote.ui')).sidebarVisible),
    true,
  );
  assert.ok(geometry.ai <= 390);
  await page.screenshot({ path: '/tmp/ui08-narrow.png' });
  await page.locator('.sidebar-fab').click();
  await page.locator('.zz-sidebar').waitFor();
  await aside.waitFor({ state: 'hidden' });
  await toggle.click();
  await aside.waitFor();
  assert.equal(await page.locator('.zz-sidebar').isVisible(), false);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().includes('view=capture'))
      .setSize(1280, 680),
  );
  await page.locator('.zz-sidebar').waitFor();
  await page.keyboard.press('Meta+,');
  await page.locator('.settings').waitFor();
  await toggle.click();
  await aside.waitFor();
  assert.equal(await page.locator('.settings').count(), 0);
  console.log('[e2e] ✅ UI-08 五主题、持久化、顶部 AI、实时文件、IME、多行、停止与窄窗通过');
} catch (error) {
  console.error('[ui08] UI error:', await page.locator('.ask-sidebar').innerText());
  await page.screenshot({ path: '/tmp/ui08-failure.png' });
  throw error;
} finally {
  releaseJudge();
  await close();
  server.close();
}
