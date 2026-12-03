/** 开发版的原生窗口标题应在 renderer 加载后仍带「开发版」后缀。 */
import assert from 'node:assert/strict';
import { launchApp } from './harness.mjs';

const { app, page, close } = await launchApp({
  prefix: 'zzdevwin-',
  extraEnv: { ZZNOTE_DEV: '1' },
});
try {
  await page.locator('.titlebar').waitFor();
  await page.waitForLoadState('load');

  const window = await app.browserWindow(page);
  const title = await window.evaluate((win) => win.getTitle());
  assert.equal(title, '知周AI笔记（开发版）');
  console.log('[e2e] ✅ 开发版窗口标识通过');
} finally {
  await close();
}
