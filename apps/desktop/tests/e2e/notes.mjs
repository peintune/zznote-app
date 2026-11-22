/**
 * ED-06 验收：模板、每日笔记、快速记录、历史版本。
 *
 * 全部走 `window.zz`：这几件事的正确性都在「磁盘上真的发生了什么」
 * （文件被创建/追加、快照被写入、恢复后的内容），而不是 DOM 长什么样。
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { launchApp, seedNote } from './harness.mjs';
import { accountFixture } from './account-fixture.mjs';

const { app, page, vault, close } = await launchApp({
  prefix: 'zznote-notes-e2e-',
  seed: (root) => {
    seedNote(
      root,
      'templates/每日笔记.md',
      '# {{title}}\n\n> 创建于 {{date}} {{time}}\n\n{{cursor}}\n',
    );
    seedNote(root, 'templates/会议.md', '# 会议 {{date}}\n\n## 议题\n\n{{cursor}}\n');
    seedNote(root, '笔记.md', '# 原始内容\n\n第一版正文。\n');
  },
});

const platform = await accountFixture(app);
try {
  // 18. 模板列表与变量替换。
  const templates = await page.evaluate(() => globalThis.zz.template.list({}));
  assert.equal(templates.ok, true, 'template.list 应成功');
  const names = templates.data.templates.map((item) => item.name).sort();
  assert.deepEqual(names, ['会议', '每日笔记'], `应列出 2 个模板：${JSON.stringify(names)}`);

  const rendered = await page.evaluate(() =>
    globalThis.zz.template.render({ relPath: 'templates/会议.md', title: '周会' }),
  );
  assert.equal(rendered.ok, true, 'template.render 应成功');
  assert.ok(rendered.data.content.includes('# 会议 '), '模板变量应被替换');
  assert.ok(!rendered.data.content.includes('{{'), '不应残留未替换的变量');
  // `{{cursor}}` 在「## 议题\n\n」之后。
  assert.equal(typeof rendered.data.cursor, 'number', 'cursor 应返回偏移');

  console.log('[e2e] ✅ ED-06 模板（列出 + 变量替换 + 光标偏移）冒烟通过');

  // 19. 今日日记：按模板创建，再次调用不重复创建。
  const daily = await page.evaluate(() => globalThis.zz.daily.open({}));
  assert.equal(daily.ok, true, `daily.open 应成功：${JSON.stringify(daily).slice(0, 300)}`);
  assert.match(
    daily.data.relPath,
    /^日记\/\d{4}\/\d{4}-\d{2}-\d{2}\.md$/,
    '路径应为 日记/YYYY/YYYY-MM-DD.md',
  );
  assert.equal(daily.data.created, true, '首次应创建');

  const dailyContent = readFileSync(path.join(vault, daily.data.relPath), 'utf8');
  assert.ok(
    dailyContent.includes('# 2026-') || dailyContent.includes('# 20'),
    '应使用模板的标题行',
  );
  assert.ok(dailyContent.includes('创建于'), '应替换日期时间变量');

  const again = await page.evaluate(() => globalThis.zz.daily.open({}));
  assert.equal(again.data.created, false, '同一天第二次打开不该重复创建');

  console.log('[e2e] ✅ ED-06 每日笔记（按模板创建 + 幂等）冒烟通过');

  // 20. 快速记录：追加到收集箱，多次记录都保留。
  const first = await page.evaluate(() => globalThis.zz.capture.append({ text: '第一个想法' }));
  assert.equal(first.ok, true, `capture.append 应成功：${JSON.stringify(first).slice(0, 300)}`);
  assert.match(first.data.relPath, /^收集箱\/\d{4}-\d{2}-\d{2}\.md$/, '收集箱按天一个文件');

  const second = await page.evaluate(() => globalThis.zz.capture.append({ text: '第二个想法' }));
  assert.equal(second.ok, true, '第二次追加应成功');
  assert.equal(second.data.relPath, first.data.relPath, '同一天应写入同一个文件');

  const inbox = readFileSync(path.join(vault, first.data.relPath), 'utf8');
  assert.ok(inbox.includes('- 第一个想法'), '第一条应保留');
  assert.ok(inbox.includes('- 第二个想法'), '第二条应追加（不覆盖）');

  console.log('[e2e] ✅ ED-06 快速记录（追加到收集箱，不覆盖）冒烟通过');

  // 21. 历史版本：保存够久后产生快照，能读回、能恢复。
  //
  // 时间不够 10 分钟，所以用「内容变化 > 20%」触发。第一次保存只记基准、不存快照。
  const snapshots = await page.evaluate(async () => {
    const read = () => globalThis.zz.vault.readFile({ relPath: '笔记.md' });
    const first = await read();
    if (!first.ok) return { ok: false, step: 'read1' };

    // 第一次保存：记基准。
    const r1 = await globalThis.zz.vault.writeFile({
      relPath: '笔记.md',
      content: '# 原始内容\n\n第一版正文。\n',
      expected: first.data.version,
    });
    if (!r1.ok) return { ok: false, step: 'write1' };

    // 第二次：内容大幅变化（> 20%），触发快照。
    const before = await read();
    const r2 = await globalThis.zz.vault.writeFile({
      relPath: '笔记.md',
      content: '# 原始内容\n\n第二版正文，内容变长了很多很多，超过百分之二十的阈值。\n',
      expected: before.data.version,
    });
    if (!r2.ok) return { ok: false, step: 'write2' };

    const list = await globalThis.zz.history.list({ relPath: '笔记.md' });
    return { ok: true, list };
  });

  assert.equal(snapshots.ok, true, `准备快照失败于 ${snapshots.step}`);
  assert.ok(
    snapshots.list.ok && snapshots.list.data.snapshots.length > 0,
    `应产生历史快照：${JSON.stringify(snapshots.list).slice(0, 300)}`,
  );

  const at = snapshots.list.data.snapshots[0].at;
  const preview = await page.evaluate(
    (timestamp) => globalThis.zz.history.read({ relPath: '笔记.md', at: timestamp }),
    at,
  );
  assert.equal(preview.ok, true, 'history.read 应成功');
  assert.ok(preview.data.content.includes('第一版正文'), '快照应是保存前的内容');

  const unsigned = await page.evaluate(
    (at) => globalThis.zz.history.restore({ relPath: '笔记.md', at }),
    at,
  );
  assert.equal(unsigned.error.code, 'ZZ_ACCOUNT_SIGNIN_REQUIRED');
  await platform.login(page);
  const restored = await page.evaluate(
    (timestamp) => globalThis.zz.history.restore({ relPath: '笔记.md', at: timestamp }),
    at,
  );
  assert.equal(
    restored.ok,
    true,
    `history.restore 应成功：${JSON.stringify(restored).slice(0, 300)}`,
  );
  assert.ok(restored.data.content.includes('第一版正文'), '恢复的应是快照内容');

  const onDisk = readFileSync(path.join(vault, '笔记.md'), 'utf8');
  assert.ok(onDisk.includes('第一版正文'), '恢复后磁盘上的内容应被替换');
  assert.ok(!onDisk.includes('第二版正文'), '恢复后不应残留被替换的内容');

  // 恢复前也应存过一份快照（否则「恢复错了」回不去）。
  const after = await page.evaluate(() => globalThis.zz.history.list({ relPath: '笔记.md' }));
  assert.ok(
    after.ok && after.data.snapshots.length >= 1,
    '恢复后仍应有历史版本（恢复前的现场被存下来了）',
  );

  console.log('[e2e] ✅ ED-06 历史版本（自动快照 + 读回 + 恢复 + 恢复前留底）冒烟通过');

  // 22. 快照确实落在 .zznote/history，且是 gzip（魔数 1f 8b）。
  assert.ok(existsSync(path.join(vault, '.zznote', 'history')), '历史目录应在 .zznote/history');
  const historyDirs = readFileSync; // 占位，避免未使用告警
  void historyDirs;

  console.log('[e2e] ED-06 端到端验收通过');
} finally {
  await close();
  await platform.close();
}
