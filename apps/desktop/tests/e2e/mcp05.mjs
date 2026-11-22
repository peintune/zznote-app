/* eslint-disable no-undef -- page.evaluate / waitForFunction 在渲染进程里运行 */
/**
 * MCP-05 E2E：外部 AI 设置页。
 *
 * 点真实的设置页，不只调 IPC：此前 MCP 写工具在发布版里无法启用，而设置页一个都没有。
 * 这里验证：页面能打开、设置落盘、配置按当前设置与授权生成、非 Pro 时如实说明。
 * 「生成的配置交给真实打包产物后权限是否生效」在 `tests/mcp-config-bundle.test.mjs` 里测。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { launchApp, seedNote } from './harness.mjs';

const { app, page, vault, close } = await launchApp({
  prefix: 'zz-mcp05-',
  seed: (v) => seedNote(v, '已有.md', '# 已有\n'),
});

try {
  await page.locator('.sidebar footer').getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('.settings .nav-item', { hasText: '外部 AI' }).click();
  await page.locator('.mcp').waitFor();
  console.log('[e2e] ✅ 设置里有「外部 AI」页');

  // 默认：只读，配置里是 read。
  await page.locator('pre.config').waitFor({ timeout: 10_000 });
  let config = await page.locator('pre.config').innerText();
  assert.ok(config.startsWith('claude mcp add zznote '), 'Claude Code 标签应是一条命令');
  assert.ok(config.includes("ZZNOTE_MCP_MODE=read'"), '默认应是只读');
  assert.ok(config.includes('zznote-mcp.cjs'), '应带真实的启动脚本路径');
  assert.ok(config.includes(vault) || config.includes(path.basename(vault)), '应带笔记库路径');
  assert.equal(await page.locator('.mode').innerText(), '当前配置：只读');
  console.log('[e2e] ✅ 默认只读，配置带真实脚本与笔记库路径');

  // 切换客户端：JSON 合法，结构正确。
  await page.getByRole('tab', { name: 'Claude Desktop' }).click();
  await page.waitForFunction(() =>
    document.querySelector('pre.config')?.textContent?.trim().startsWith('{'),
  );
  config = await page.locator('pre.config').innerText();
  const parsed = JSON.parse(config);
  assert.equal(parsed.mcpServers.zznote.env.ELECTRON_RUN_AS_NODE, '1');
  assert.deepEqual(parsed.mcpServers.zznote.args.slice(1), ['--vault', vault]);
  console.log('[e2e] ✅ Claude Desktop 标签生成合法 JSON');

  // 勾选读写：E2E 里没有 Pro 授权，必须如实说「仍是只读」，配置也仍是只读。
  await page.getByLabel('允许外部工具新建、追加和修改笔记').check();
  await page.locator('.warn', { hasText: '写入需要 Pro' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.mode')?.textContent?.includes('只读'));
  const afterToggle = JSON.parse(await page.locator('pre.config').innerText());
  assert.equal(afterToggle.mcpServers.zznote.env.ZZNOTE_MCP_MODE, 'read', '非 Pro 时配置仍是只读');
  assert.equal(afterToggle.mcpServers.zznote.env.ZZNOTE_MCP_PRO, '0');
  console.log('[e2e] ✅ 勾选读写但非 Pro：如实提示，配置仍是只读');

  // 设置落盘在 userData，不在笔记库里。
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
  const saved = JSON.parse(readFileSync(path.join(userData, 'mcp-settings.json'), 'utf8'));
  assert.equal(saved.allowWrite, true, '勾选应落盘');
  const inVault = await page.evaluate(() => globalThis.zz.vault.listFiles({ relPath: '' }));
  assert.ok(!JSON.stringify(inVault).includes('mcp-settings'), '设置不能放进笔记库');
  console.log('[e2e] ✅ 设置落盘在 userData，不在笔记库里');

  // 排除目录：添加、规范化去重、进配置、移除；非法输入被拦。
  await page.getByLabel('文件夹名，例如 私密').fill('私密');
  await page.getByRole('button', { name: '添加', exact: true }).click();
  await page.locator('.folders li', { hasText: '私密' }).waitFor();
  await page.waitForFunction(() =>
    document.querySelector('pre.config')?.textContent?.includes('ZZNOTE_MCP_EXCLUDE'),
  );
  assert.equal(
    JSON.parse(await page.locator('pre.config').innerText()).mcpServers.zznote.env
      .ZZNOTE_MCP_EXCLUDE,
    '私密',
  );

  await page.getByLabel('文件夹名，例如 私密').fill('a,b');
  await page.getByRole('button', { name: '添加', exact: true }).click();
  await page.locator('.warn', { hasText: '不能包含逗号' }).waitFor();
  assert.equal(await page.locator('.folders li').count(), 1, '含逗号的目录不应被加入');

  await page.getByLabel('文件夹名，例如 私密').fill('../外面');
  await page.getByRole('button', { name: '添加', exact: true }).click();
  assert.equal(await page.locator('.folders li').count(), 1, '含 .. 的目录不应被加入');
  console.log('[e2e] ✅ 排除目录：添加进配置，含逗号或 .. 被拦');

  await page.getByRole('button', { name: '移除 私密' }).click();
  await page.waitForFunction(
    () => !document.querySelector('pre.config')?.textContent?.includes('ZZNOTE_MCP_EXCLUDE'),
  );
  console.log('[e2e] ✅ 移除目录后配置同步更新');

  // 重新打开设置页：状态从磁盘恢复。
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.locator('.sidebar footer').getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('.settings .nav-item', { hasText: '外部 AI' }).click();
  assert.equal(
    await page.getByLabel('允许外部工具新建、追加和修改笔记').isChecked(),
    true,
    '勾选应保持',
  );
  console.log('[e2e] ✅ 重新打开后设置保持');

  // 契约：非法入参被拒绝（主进程校验，不信任界面）。
  const bad = await page.evaluate(() =>
    globalThis.zz.mcp.saveSettings({ allowWrite: true, exclude: ['a,b'] }),
  );
  assert.equal(bad.ok, false);
  const traversal = await page.evaluate(() =>
    globalThis.zz.mcp.saveSettings({ allowWrite: false, exclude: ['x/../y'] }),
  );
  assert.equal(traversal.ok, false, '主进程必须自己校验，不能只靠界面');
  const abs = await page.evaluate(() =>
    globalThis.zz.mcp.saveSettings({ allowWrite: false, exclude: ['/etc'] }),
  );
  assert.equal(abs.ok, false);
  const extra = await page.evaluate(() =>
    globalThis.zz.mcp.saveSettings({ allowWrite: false, exclude: [], token: 'x' }),
  );
  assert.equal(extra.ok, false, '多余字段被 strict 契约拒绝');
  console.log('[e2e] ✅ 主进程拒绝逗号、.. 、绝对路径与多余字段');

  console.log('\n[e2e] MCP-05 全部通过');
} finally {
  await close();
}
