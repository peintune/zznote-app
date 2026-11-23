/* eslint-disable no-undef -- page.evaluate runs in renderer */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { launchApp, seedNote } from './harness.mjs';
import { accountFixture } from './account-fixture.mjs';
const { app, page, vault, close } = await launchApp({
  prefix: 'zzui09-',
  seed(root) {
    seedNote(root, '阅读笔记.md', '# 阅读与留白\n\n第一版正文。\n');
  },
});
const platform = await accountFixture(app);
try {
  await page.locator('[data-path="阅读笔记.md"]').click();
  await page.locator('.tiptap-content').waitFor();
  const card = page.locator('.daily-reminder-card');
  await card.waitFor();
  assert.equal(await card.evaluate((el) => el.tagName), 'ASIDE');
  assert.equal(
    await card.getByRole('button', { name: '今天不再提醒签到', exact: true }).count(),
    1,
  );
  await card.getByRole('button', { name: '今天不再提醒签到', exact: true }).click();
  await card.waitFor({ state: 'hidden' });
  await page.reload();
  await page.locator('.tiptap-content').waitFor();
  assert.equal(await card.count(), 0, '关闭后当天重启也不打扰');
  await page.evaluate(() => localStorage.removeItem('zznote.checkin.dismissedDay'));
  await page.reload();
  await card.waitFor();
  await page.locator('.tiptap-content').waitFor();
  const ai = page.getByRole('button', { name: 'AI 助手', exact: true });
  assert.equal((await ai.innerText()).trim(), '', 'AI 入口只有图标，保留无障碍名称');
  const iconBox = await ai.boundingBox();
  assert.ok(iconBox.width === 28 && iconBox.height === 28);
  const dimensions = await page.evaluate(() => {
    const main = document
      .querySelector('.main:not([style*="display: none"])')
      .getBoundingClientRect();
    const content = document.querySelector('.main .content').getBoundingClientRect();
    const footer = document.querySelector('.sidebar footer').getBoundingClientRect();
    const status = document.querySelector('.statusbar').getBoundingClientRect();
    const paper = document.querySelector('.tiptap-content').getBoundingClientRect();
    const host = document.querySelector('.tiptap-host').getBoundingClientRect();
    return {
      left: content.x - main.x,
      right: main.right - content.right,
      footer: footer.height,
      status: status.height,
      paper: paper.width,
      toolbarOffset: Math.abs(status.left - paper.left) + Math.abs(status.right - paper.right),
      gutter: paper.x - host.x,
      footerButtons: [...document.querySelectorAll('.sidebar footer button')].map(
        (el) => el.getBoundingClientRect().height,
      ),
    };
  });
  assert.ok(dimensions.left >= 12 && dimensions.right >= 12, JSON.stringify(dimensions));
  assert.ok(dimensions.footer >= 48 && dimensions.status >= 48);
  assert.ok(dimensions.footerButtons.every((h) => h >= 32));
  assert.ok(dimensions.paper <= 762 && dimensions.gutter >= 12);
  assert.ok(dimensions.toolbarOffset < 1, JSON.stringify(dimensions));
  await page.screenshot({ path: '../../docs/design/evidence/UI-09-workspace.png' });
  const prepared = await page.evaluate(async () => {
    let current = await window.zz.vault.readFile({ relPath: '阅读笔记.md' });
    await window.zz.vault.writeFile({
      relPath: '阅读笔记.md',
      content: current.data.content,
      expected: current.data.version,
    });
    current = await window.zz.vault.readFile({ relPath: '阅读笔记.md' });
    await window.zz.vault.writeFile({
      relPath: '阅读笔记.md',
      content: '# 第二版\n\n第二版正文变得很长，用来验证登录后恢复旧内容，而不是自动覆盖文件。',
      expected: current.data.version,
    });
    return window.zz.history.list({ relPath: '阅读笔记.md' });
  });
  const at = prepared.data.snapshots[0].at;
  const blocked = await page.evaluate(
    (at) => window.zz.history.restore({ relPath: '阅读笔记.md', at }),
    at,
  );
  assert.equal(blocked.error.code, 'ZZ_ACCOUNT_SIGNIN_REQUIRED');
  assert.match(readFileSync(path.join(vault, '阅读笔记.md'), 'utf8'), /第二版正文/);
  await page.locator('.sidebar footer').getByTitle('更多', { exact: true }).click();
  await page.getByText('历史版本', { exact: true }).click();
  const history = page.locator('.zz-history');
  await history.locator('.preview pre').waitFor();
  await history.getByRole('button', { name: '注册 / 登录后恢复', exact: true }).click();
  const login = page.locator('.ai-account-dialog');
  await login.waitFor();
  await login.locator('#account-email').fill('history@example.com');
  await login.getByRole('button', { name: '发送验证码', exact: true }).click();
  await login.locator('#account-code').fill('123456');
  await login.getByRole('button', { name: '验证并登录', exact: true }).click();
  await login.getByText('history@example.com', { exact: true }).waitFor();
  assert.match(
    readFileSync(path.join(vault, '阅读笔记.md'), 'utf8'),
    /第二版正文/,
    '登录本身不能覆盖笔记',
  );
  await login.getByRole('button', { name: '关闭账号与积分', exact: true }).click();
  await history.getByRole('button', { name: '恢复这个版本', exact: true }).click();
  await history.waitFor({ state: 'hidden' });
  assert.match(readFileSync(path.join(vault, '阅读笔记.md'), 'utf8'), /第一版正文/);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().includes('view=capture'))
      .setSize(780, 680),
  );
  await page.waitForFunction(() => window.innerWidth === 780);
  await page.screenshot({ path: '../../docs/design/evidence/UI-09-narrow.png' });
  console.log('[e2e] ✅ UI-09 悬浮签到可关闭、48px底栏、阅读边界、图标AI入口与注册后手动恢复通过');
} finally {
  await close();
  await platform.close();
}
