/* eslint-disable no-undef -- page.evaluate 在浏览器上下文执行 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { launchApp, seedNote } from './harness.mjs';

const answer = '独立窗口里的星桥值班答复。';
const note = '值班/星桥手册.md';
const appModifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const { app, page, close } = await launchApp({
  prefix: 'zz-assistant-window-',
  seed(root) {
    seedNote(root, note, '# 星桥值班\n\n星桥的值班窗口是每天八点。');
  },
});

const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { messages } = JSON.parse(body);
  const searched = messages.some((message) => message.role === 'tool');
  const message = searched
    ? { content: `${answer}[1]` }
    : {
        content: '',
        tool_calls: [
          {
            id: 'call_find',
            type: 'function',
            function: { name: 'search_notes', arguments: JSON.stringify({ query: '星桥值班' }) },
          },
        ],
      };
  response.setHeader('Content-Type', 'application/json');
  response.end(
    JSON.stringify({
      choices: [{ message, finish_reason: searched ? 'stop' : 'tool_calls' }],
    }),
  );
});

const auxiliaryWindow = (view) =>
  app.windows().find((candidate) => new URL(candidate.url()).searchParams.get('view') === view);

const isVisible = (view) =>
  app.evaluate(
    ({ BrowserWindow }, key) =>
      BrowserWindow.getAllWindows().some(
        (window) =>
          new URL(window.webContents.getURL()).searchParams.get('view') === key &&
          window.isVisible(),
      ),
    view,
  );

async function waitForHidden(view) {
  await app.evaluate(({ BrowserWindow }, key) => {
    const target = BrowserWindow.getAllWindows().find(
      (window) => new URL(window.webContents.getURL()).searchParams.get('view') === key,
    );
    if (!target?.isVisible()) return;
    return new Promise((resolve) => target.once('hide', resolve));
  }, view);
}

try {
  await page.locator('.sidebar .row').first().waitFor();
  await page.evaluate(() =>
    window.zz.capture.setPrefs({ accelerator: 'CommandOrControl+Shift+K' }),
  );
  await page.locator('.titlebar').getByRole('button', { name: '快速记录', exact: true }).click();
  const capture = auxiliaryWindow('capture');
  const shortcut = capture.locator('.shortcut-hint');
  await shortcut.waitFor();
  assert.match(await shortcut.innerText(), /(?:⌘⇧K|Ctrl\+Shift\+K)/);
  assert.equal(await isVisible('capture'), true);
  await capture.locator('textarea').press('Escape');
  await waitForHidden('capture');

  await page.waitForFunction(
    async () => {
      const result = await window.zz.ai.ask({ question: '星桥值班', forceSearch: true });
      return result.ok && result.data.sources.length > 0;
    },
    undefined,
    { timeout: 20000 },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const provider = await page.evaluate(
    (port) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'standalone-fixture',
          label: '独立窗口测试服务',
          endpoint: `http://127.0.0.1:${port}/v1`,
          model: 'fixture',
          stream: false,
          timeout: 30,
        },
        key: '',
        sessionOnly: true,
      }),
    server.address().port,
  );
  assert.equal(provider.ok, true);

  const created = app.waitForEvent('window');
  await page.keyboard.press(`${appModifier}+Shift+j`);
  const assistant = await created;
  await assistant.waitForURL(/view=assistant/);
  const input = assistant.locator('.search textarea');
  await input.fill('请按星桥值班笔记回答');
  await input.press('Enter');
  await assistant.getByText(answer, { exact: false }).waitFor();
  assert.equal(await isVisible('assistant'), true);
  assert.equal(await page.locator('.ask-sidebar').isVisible(), false);

  await input.press('Escape');
  await waitForHidden('assistant');
  await page.keyboard.press(`${appModifier}+Shift+j`);
  await assistant.getByText(answer, { exact: false }).waitFor();
  assert.equal(auxiliaryWindow('assistant'), assistant);
  assert.equal(await isVisible('assistant'), true);
  await assistant.locator('.source-head').first().click();
  await waitForHidden('assistant');
  await page.locator(`.tab.active .activate[title="${note}"]`).waitFor();
  await page.keyboard.press(`${appModifier}+j`);
  await page.locator('.ask-sidebar').waitFor({ state: 'visible' });

  const hint = page.locator('.ask-shortcut');
  assert.match(await hint.innerText(), /(?:⌘⇧J|Ctrl\+Shift\+J)/);
  await hint.click();
  const settings = page.locator('[data-shortcut="assistant"]');
  await settings.getByRole('heading', { name: 'AI 助手全局快捷键' }).waitFor();
  await settings.getByRole('button', { name: '修改', exact: true }).click();
  await page.keyboard.press('Alt+Shift+k');
  await page.waitForFunction(async () => {
    const result = await window.zz.assistant.getShortcut({});
    return result.ok && result.data.accelerator === 'Alt+Shift+K';
  });
  await page.getByRole('button', { name: '返回', exact: true }).click();
  assert.match(await hint.innerText(), /(?:⌥⇧K|Alt\+Shift\+K)/);

  const shown = app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('view=assistant'),
    );
    if (win?.isVisible()) return;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('独立 AI 助手没有打开')), 5000);
      win.once('show', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  });
  await page.keyboard.press('Alt+Shift+k');
  await shown;
  await assistant
    .locator('.window-shortcut')
    .filter({ hasText: /(?:⌥⇧K|Alt\+Shift\+K)/ })
    .waitFor();
  await input.press('Escape');
  await waitForHidden('assistant');
  await hint.click();
  await settings.getByRole('checkbox', { name: '启用全局快捷键' }).uncheck();
  await page.waitForFunction(async () => {
    const result = await window.zz.assistant.getShortcut({});
    return result.ok && !result.data.globalShortcut;
  });
  await page.getByRole('button', { name: '返回', exact: true }).click();
  assert.equal(await hint.innerText(), '全局快捷键已关闭');
  console.log('[e2e] ✅ 快速记录、独立 AI 问答、全局快捷键提示、改键及关闭');
} finally {
  await close();
  if (server.listening) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
