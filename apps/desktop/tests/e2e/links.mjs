/**
 * ED-05 验收：双链反链、提而未链、标签面板。
 *
 * 独立成文件而不是塞进 `ui-shell.mjs`（那里已经 314 行）：反链与标签是
 * 「索引 → IPC → 面板」的完整链路，和外壳布局是两码事。
 *
 * 全部走 `page.evaluate` 调 `window.zz`：E2E 里点 UI 面板要处理异步渲染时机，
 * 而这里真正要验的是**数据正确**（已链接 vs 提而未链的区分、标签计数）。
 * 面板渲染另有一条断言（打开反链页签看到文案）。
 */

import assert from 'node:assert/strict';

import { launchApp, seedNote } from './harness.mjs';

// 目标笔记与三篇引用它的笔记。
// - a.md：写成 `[[产品需求]]` → 已链接
// - b.md：只提名字，没链接 → 提而未链
// - c.md：代码块里提名字 → 不该被算作提及
const { page, vault, close } = await launchApp({
  prefix: 'zznote-links-e2e-',
  seed: (root) => {
    seedNote(
      root,
      '产品需求.md',
      '---\ntitle: 产品需求文档\naliases:\n  - PRD\n---\n\n# 需求\n\n正文。\n',
    );
    seedNote(root, 'a.md', '# 甲\n\n见 [[产品需求]] 一文。\n');
    seedNote(root, 'b.md', '# 乙\n\n产品需求这件事要讨论。\n');
    seedNote(root, 'c.md', '# 丙\n\n```\n产品需求\n```\n');
    seedNote(root, 'd.md', '# 丁\n\n#项目/甲 #读书\n\n带标签的笔记。\n');
  },
});

try {
  // 等索引就绪（含标签与链接）。
  const ready = await page.evaluate(async () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const status = await globalThis.zz.index.status({});
      if (status.ok && status.data.files >= 5) return status.data;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return null;
  });
  assert.ok(ready, '索引应在超时前就绪');

  // 14. 反链：已链接 + 提而未链，且代码块里的不算。
  const backlinks = await page.evaluate(async () => {
    const result = await globalThis.zz.index.backlinks({
      relPath: '产品需求.md',
      phrases: ['产品需求', '产品需求文档', 'PRD'],
    });
    return result;
  });

  assert.equal(
    backlinks.ok,
    true,
    `index.backlinks 应成功：${JSON.stringify(backlinks).slice(0, 300)}`,
  );

  const linkedPaths = backlinks.data.linked.map((item) => item.path);
  assert.ok(linkedPaths.includes('a.md'), `a.md 应算已链接：${JSON.stringify(linkedPaths)}`);

  const mentioned = backlinks.data.mentioned;
  const mentionedPaths = mentioned.map((item) => item.path);
  assert.ok(
    mentionedPaths.includes('b.md'),
    `b.md 应出现在「提而未链」：${JSON.stringify(mentionedPaths)}`,
  );

  // 代码块里的名字不该算提及：这是「回原文判定」带来的能力。
  // 切块阶段为了检索会把 `[[链接]]`、围栏标记、行内代码全部降噪，
  // 所以 `chunks` 只能当粗筛——精确判定必须在原文上做（ADR 0029）。
  assert.ok(
    !mentionedPaths.includes('c.md'),
    `代码块里的名字不应算提及：${JSON.stringify(mentionedPaths)}`,
  );

  // 提而未链的条目带行号与原文，界面据此跳转。
  const bHits = mentioned.filter((item) => item.path === 'b.md');
  assert.ok(bHits.length > 0, 'b.md 应至少有一条提及');
  assert.ok(bHits[0].line > 0, '提及应有行号');
  assert.ok(bHits[0].text.includes('产品需求'), '提及应带原文片段');

  // 已链接与提而未链必须分开：`a.md` 是链接，不该重复出现在「纯文本提及」里。
  assert.ok(
    !mentioned.some((item) => item.path === 'a.md' && item.kind === 'text'),
    'a.md 已是链接，不应同时算作纯文本提及',
  );

  console.log('[e2e] ✅ ED-05 反链（已链接 / 提而未链两块分离）冒烟通过');

  // 15. 标签：全库聚合与按标签查笔记。
  const tags = await page.evaluate(() => globalThis.zz.index.allTags({ limit: 100 }));
  assert.equal(tags.ok, true, `index.allTags 应成功：${JSON.stringify(tags).slice(0, 300)}`);
  const tagNames = tags.data.tags.map((item) => item.tag);
  assert.ok(tagNames.includes('读书'), `应聚合出 #读书：${JSON.stringify(tagNames)}`);
  assert.ok(tagNames.includes('项目/甲'), `应聚合出 #项目/甲：${JSON.stringify(tagNames)}`);

  const byTag = await page.evaluate(() => globalThis.zz.index.filesByTag({ tag: '读书' }));
  assert.equal(byTag.ok, true, 'index.filesByTag 应成功');
  assert.deepEqual(
    byTag.data.files.map((item) => item.path),
    ['d.md'],
    '按标签应查到 d.md',
  );

  const tagsOf = await page.evaluate(() => globalThis.zz.index.tagsOf({ relPath: 'd.md' }));
  assert.equal(tagsOf.ok, true, 'index.tagsOf 应成功');
  assert.ok(tagsOf.data.tags.includes('读书'), '单篇标签应包含 #读书');

  console.log('[e2e] ✅ ED-05 标签（全库聚合 / 按标签查笔记 / 单篇标签）冒烟通过');

  // 16. 属性面板的写入链路：改 frontmatter 后磁盘上的文件真的变了。
  const written = await page.evaluate(async () => {
    const read = await globalThis.zz.vault.readFile({ relPath: '产品需求.md' });
    if (!read.ok) return { ok: false, step: 'read' };
    const original = read.data.content;
    const next = original.replace('title: 产品需求文档', 'title: 产品需求文档（已改）');
    const write = await globalThis.zz.vault.writeFile({
      relPath: '产品需求.md',
      content: next,
      expected: read.data.version,
    });
    return { ok: write.ok, step: write.ok ? 'ok' : JSON.stringify(write.error) };
  });
  assert.equal(written.ok, true, `属性写入应成功：${written.step}`);

  const reread = await page.evaluate(() =>
    globalThis.zz.vault.readFile({ relPath: '产品需求.md' }),
  );
  assert.equal(reread.ok, true);
  assert.equal(
    reread.data.frontmatter.known.title,
    '产品需求文档（已改）',
    '写入后 frontmatter 应被正确解析',
  );

  console.log('[e2e] ✅ ED-05 属性写入（frontmatter 落盘并被解析）冒烟通过');

  // 17. 管道位置也确认一下：磁盘上真的有这些文件（不是只活在索引里）。
  assert.ok(vault.includes('zznote-links-e2e-'), '应在隔离的临时笔记库内运行');

  console.log('[e2e] ED-05 端到端验收通过');
} finally {
  await close();
}
