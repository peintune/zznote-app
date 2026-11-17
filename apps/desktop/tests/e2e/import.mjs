/**
 * IMP-01 / IMP-02 验收：导入框架与各来源导入器。
 *
 * 独立成文件：`viewers.mjs` 超过 400 行上限，而导入与查看器是两条独立链路。
 *
 * 所有浏览器侧代码都通过 `page.evaluate` 执行，不需要 `no-undef` 例外。
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { launchApp } from './harness.mjs';

/** 1x1 透明 PNG。 */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * 造一个 store 模式的 docx。
 *
 * 现场构造而不是塞二进制 fixture：fixture 在 review 时看不出内容，
 * 改一个字都得重新生成。
 */
function makeDocx(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  const crc = (buf) => {
    let value = 0xffffffff;
    for (const byte of buf) {
      value ^= byte;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
    }
    return (value ^ 0xffffffff) >>> 0;
  };

  for (const [name, content] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const sum = crc(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += 30 + nameBytes.length + data.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(entries).length;
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralBuf, end]);
}

// seed 一个 md：索引服务启动时若目录为空，watcher 可能拿不到可用的事件源，
// 后续通过 IPC 写入的文件就不会被增量索引（`files` 一直是 0）。
// 给一个初始文件能保证 watcher 正常建立。
const { page, vault, work, close } = await launchApp({
  prefix: 'zznote-import-e2e-',
  seed: (root) => writeFileSync(path.join(root, 'seed.md'), '# 种子\n'),
});

try {
  // 13. IMP-01：导入框架。直接走 IPC（目录选择框在 E2E 里没法点）。
  const importSource = path.join(work, 'import-src');
  mkdirSync(path.join(importSource, 'sub'), { recursive: true });
  writeFileSync(path.join(importSource, 'a.md'), '# 导入的笔记\n\n正文。\n');
  writeFileSync(path.join(importSource, 'sub', 'b.md'), '# 子目录笔记\n');
  writeFileSync(path.join(importSource, 'pic.png'), Buffer.from(PNG_BASE64, 'base64'));
  writeFileSync(path.join(importSource, 'skip.xyz'), 'unknown');

  // 导入器清单
  const listed = await page.evaluate(() => globalThis.zz.import.list({}));
  assert.equal(listed.ok, true, 'import.list 应成功');
  assert.ok(
    listed.data.importers.some((item) => item.id === 'markdown'),
    '应注册 markdown 导入器',
  );

  // scan 只分析，不写盘
  const scanned = await page.evaluate(async (sourceDir) => {
    const before = await globalThis.zz.vault.listFiles({ relPath: '导入' }).catch(() => null);
    const result = await globalThis.zz.import.scan({
      importerId: 'markdown',
      sourceDir,
      targetDir: '导入/imp-test',
      onConflict: 'rename',
    });
    const after = await globalThis.zz.vault.listFiles({ relPath: '导入' }).catch(() => null);
    return { result, beforeOk: before?.ok ?? false, afterOk: after?.ok ?? false };
  }, importSource);

  assert.equal(
    scanned.result.ok,
    true,
    `scan 应成功，实际：${JSON.stringify(scanned.result).slice(0, 400)}`,
  );
  const plan = scanned.result.data;
  assert.equal(plan.stats.notes, 2, '应识别 2 篇笔记');
  assert.equal(plan.stats.attachments, 1, '应识别 1 个附件');
  assert.ok(
    plan.warnings.some((w) => w.includes('skip.xyz')),
    '不支持的扩展名应给出警告',
  );
  // scan 不写盘：导入目录在 scan 前后都不存在。
  assert.equal(scanned.beforeOk, false, 'scan 前不应存在 导入/ 目录');
  assert.equal(scanned.afterOk, false, 'scan 不应对笔记库产生任何写入');

  // run 真正执行
  const ran = await page.evaluate(async (sourceDir) => {
    const result = await globalThis.zz.import.run({
      importerId: 'markdown',
      sourceDir,
      targetDir: '导入/imp-test',
      onConflict: 'rename',
    });
    return result;
  }, importSource);

  assert.equal(ran.ok, true, 'run 应成功');
  assert.equal(ran.data.report.stats.ok, 3, '应成功导入 3 个文件');
  assert.equal(ran.data.report.stats.failed, 0, '不应有失败');
  assert.equal(ran.data.report.cancelled, false, '不应被取消');

  // 磁盘校验
  assert.ok(existsSync(path.join(vault, '导入/imp-test/a.md')), 'a.md 应落盘');
  assert.ok(existsSync(path.join(vault, '导入/imp-test/sub/b.md')), '子目录结构应保留');
  assert.ok(existsSync(path.join(vault, '导入/imp-test/pic.png')), '附件应落盘');
  assert.equal(
    existsSync(path.join(vault, '导入/imp-test/skip.xyz')),
    false,
    '不支持的扩展名不应落盘',
  );

  // markdown 导入器不注入 frontmatter（源本来就是 md）
  const imported = readFileSync(path.join(vault, '导入/imp-test/a.md'), 'utf8');
  assert.equal(imported, '# 导入的笔记\n\n正文。\n', '内容应逐字节一致，不追加 frontmatter');

  // 再跑一次：rename 策略应写出 `a (1).md`
  const second = await page.evaluate(async (sourceDir) => {
    return globalThis.zz.import.run({
      importerId: 'markdown',
      sourceDir,
      targetDir: '导入/imp-test',
      onConflict: 'rename',
    });
  }, importSource);
  assert.equal(second.ok, true, '第二次 run 应成功');
  assert.ok(existsSync(path.join(vault, '导入/imp-test/a (1).md')), 'rename 策略应写出 a (1).md');

  console.log('[e2e] ✅ IMP-01 导入框架（scan 不写盘 + run 落盘 + 冲突重命名）冒烟通过');

  // 13b. IMP-02~06：九个内置导入器都已注册；HTML 能转成 Markdown。
  const importers = await page.evaluate(() => globalThis.zz.import.list({}));
  const ids = importers.data.importers.map((item) => item.id).sort();
  assert.deepEqual(
    ids,
    ['docx', 'enex', 'html', 'markdown', 'notion', 'obsidian', 'pdf', 'tnote', 'yuque'],
    '应注册 9 个内置导入器',
  );

  // HTML 导入：造一个「网页 + _files」
  const importHtmlDir = path.join(work, 'html-import-src');
  mkdirSync(path.join(importHtmlDir, 'page_files'), { recursive: true });
  writeFileSync(
    path.join(importHtmlDir, 'page.html'),
    '<html><head><title>文章</title></head><body>' +
      '<h1>大标题</h1><p>正文里有 <strong>粗体</strong> 与 <a href="https://a.com">链接</a>。</p>' +
      '<ul><li>甲</li><li>乙</li></ul>' +
      '<img src="page_files/p.png" alt="图">' +
      '</body></html>',
  );
  writeFileSync(path.join(importHtmlDir, 'page_files', 'p.png'), Buffer.from(PNG_BASE64, 'base64'));

  const htmlRun = await page.evaluate(async (sourceDir) => {
    return globalThis.zz.import.run({
      importerId: 'html',
      sourceDir,
      targetDir: '导入/html-test',
      onConflict: 'rename',
    });
  }, importHtmlDir);

  assert.equal(htmlRun.ok, true, `html 导入应成功：${JSON.stringify(htmlRun).slice(0, 300)}`);
  const htmlNote = readFileSync(path.join(vault, '导入/html-test/page.md'), 'utf8');
  assert.ok(htmlNote.includes('# 大标题'), 'HTML 标题应转成 #');
  assert.ok(htmlNote.includes('**粗体**'), 'strong 应转成 **');
  assert.ok(htmlNote.includes('[链接](https://a.com)'), '链接应保留');
  assert.ok(htmlNote.includes('- 甲'), '列表应转成 -');
  assert.ok(htmlNote.includes('![图](p.png)'), '图片路径应改写成文件名');
  assert.ok(htmlNote.includes('imported: html@'), '应补 frontmatter');
  assert.ok(
    existsSync(path.join(vault, '导入/html-test/附件/p.png')),
    '_files 里的图片应作为附件复制',
  );

  // docx 导入：造一个真实 docx。
  const docxSource = path.join(work, 'docx-src');
  mkdirSync(docxSource, { recursive: true });
  writeFileSync(
    path.join(docxSource, '合同.docx'),
    makeDocx({
      'word/document.xml':
        '<w:body>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>合同标题</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>甲方：某某公司</w:t></w:r></w:p>' +
        '</w:body>',
    }),
  );

  const docxRun = await page.evaluate(async (sourceDir) => {
    return globalThis.zz.import.run({
      importerId: 'docx',
      sourceDir,
      targetDir: '导入/docx-test',
      onConflict: 'rename',
    });
  }, docxSource);

  assert.equal(docxRun.ok, true, `docx 导入应成功：${JSON.stringify(docxRun).slice(0, 300)}`);
  const docxNote = readFileSync(path.join(vault, '导入/docx-test/合同.md'), 'utf8');
  assert.ok(docxNote.includes('# 合同标题'), 'docx 标题应转成 #');
  assert.ok(docxNote.includes('甲方：某某公司'), 'docx 正文应保留');

  console.log('[e2e] ✅ IMP-02~06 导入器（9 个已注册 + HTML/docx 转换）冒烟通过');

  // 13c. IDX-02：导入的 docx 正文能被全文搜索到。
  //
  // **在 renderer 里自己轮询**，而不是用 `page.waitForFunction` 反复发 IPC：
  // 每轮 IPC 都是一次跨进程调用，多次调用会与 worker 的全量重建交错，
  // 让「等到了又没了」这种时序问题变得难以判断。这里一次 evaluate 内
  // 循环查询，拿到稳定结果就返回。
  const docIndexed = await page.evaluate(async () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const result = await globalThis.zz.index.search({ query: '某某公司', limit: 5 });
      if (result.ok && result.data.hits.length > 0) {
        return { hits: result.data.hits.map((hit) => hit.path) };
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const status = await globalThis.zz.index.status({});
    return { hits: [], status: status.ok ? status.data : null };
  });

  assert.ok(
    docIndexed.hits.length > 0,
    `docx 正文应能被全文搜索到，实际：${JSON.stringify(docIndexed).slice(0, 300)}`,
  );
  assert.ok(
    docIndexed.hits.some((path) => path.includes('合同')),
    `命中应指向导入的 docx：${JSON.stringify(docIndexed.hits)}`,
  );

  console.log('[e2e] ✅ IDX-02 docx 正文进索引（全文搜索命中正文词）冒烟通过');

  // 13d. IMP-03：旧版 .tnote 迁移。
  //
  // 造一份真实形状的旧文档：`{"type":"doc","content":[...]}`（旧 `main.js` 把
  // `editor.getJSON()` 直接 JSON.stringify 写盘）。图片用 data: 内联——
  // 旧版 `allowBase64:true` 的粘贴就是这样存的，字节是唯一副本。
  const tnoteSource = path.join(work, 'tnote-src');
  mkdirSync(path.join(tnoteSource, '旧笔记'), { recursive: true });
  writeFileSync(
    path.join(tnoteSource, '旧笔记', '会议记录.tnote'),
    JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: '周会记录' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '本周完成 ', marks: [{ type: 'bold' }] },
            { type: 'text', text: '迁移脚本。' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '甲' }] }],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '乙' }] }],
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'image',
              attrs: { src: `data:image/png;base64,${PNG_BASE64}`, alt: '现场照片' },
            },
          ],
        },
      ],
    }),
  );

  const tnoteRun = await page.evaluate(async (sourceDir) => {
    return globalThis.zz.import.run({
      importerId: 'tnote',
      sourceDir,
      targetDir: '导入/tnote-test',
      onConflict: 'rename',
    });
  }, tnoteSource);

  assert.equal(tnoteRun.ok, true, `tnote 迁移应成功：${JSON.stringify(tnoteRun).slice(0, 400)}`);
  assert.equal(tnoteRun.data.report.stats.failed, 0, '不应有失败项');

  const migrated = readFileSync(path.join(vault, '导入/tnote-test/旧笔记/会议记录.md'), 'utf8');
  assert.ok(migrated.includes('# 周会记录'), '标题应转成 #');
  assert.ok(migrated.includes('**本周完成**'), '粗体应转成 **');
  assert.ok(migrated.includes('- 甲'), '列表应转成 -');
  assert.ok(migrated.includes('imported: tnote@'), '应补 frontmatter（含旧路径 source）');
  // 图片改写成同目录 `附件/` 下的相对路径，且不再有 data: 前缀。
  assert.match(
    migrated,
    /!\[现场照片\]\(附件\/会议记录-01-[0-9a-f]{8}\.png\)/,
    '图片应改写为附件路径',
  );
  assert.ok(!migrated.includes('data:image'), '正文里不应残留 base64');

  const assetFiles = readdirSync(path.join(vault, '导入/tnote-test/旧笔记/附件'));
  assert.equal(assetFiles.length, 1, 'data: 图片应落盘成 1 个附件文件');
  const assetBytes = readFileSync(path.join(vault, '导入/tnote-test/旧笔记/附件', assetFiles[0]));
  assert.equal(assetBytes.toString('base64'), PNG_BASE64, '落盘字节应与内联的 base64 完全一致');

  console.log('[e2e] ✅ IMP-03 旧版迁移（Tiptap JSON → Markdown + data: 图片落盘）冒烟通过');

  console.log('[e2e] IMP-01 / IMP-02 / IMP-03 端到端验收通过');
} finally {
  await close();
}
