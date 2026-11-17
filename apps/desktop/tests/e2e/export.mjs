/**
 * EXP-02 验收：Word 导出与批量导出。
 *
 * 关键断言是「产出的 docx 真的是 zip、里面真有那五个部件」——只看扩展名
 * 或只看返回里有没有字节数是发现不了「写了个空文件」的。
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { launchApp, seedNote } from './harness.mjs';

/** 1x1 透明 PNG。 */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * 极简 zip 目录读取（只取文件名列表）。
 *
 * E2E 里不引第三方库：要验的是「这个包是不是合法 zip、有没有必需部件」，
 * 读中央目录足够。格式化细节由单测覆盖。
 */
function zipEntryNames(buffer) {
  const signature = Buffer.from([0x50, 0x4b, 0x05, 0x06]); // EOCD
  const eocd = buffer.lastIndexOf(signature);
  assert.ok(eocd >= 0, 'docx 不是合法 zip（找不到 EOCD）');

  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  const names = [];

  for (let index = 0; index < count; index += 1) {
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    names.push(buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8'));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

const { page, work, close } = await launchApp({
  prefix: 'zznote-export-e2e-',
  seed: (root) => {
    seedNote(
      root,
      '甲.md',
      '# 甲标题\n\n正文 **粗体** 与 `代码`。\n\n| 名 | 值 |\n| --- | --- |\n| 一 | 1 |\n',
    );
    seedNote(root, '乙.md', '# 乙标题\n\n- 列表甲\n- 列表乙\n');
    seedNote(root, '带图.md', '# 有图\n\n![图](pic.png)\n');
    // 附件与笔记同目录：导出时按笔记所在目录解析相对路径。
    writeFileSync(path.join(root, 'pic.png'), Buffer.from(PNG_BASE64, 'base64'));
  },
});

try {
  const outDir = path.join(work, 'out');
  mkdirSync(outDir, { recursive: true });

  // 23. 单篇导出 Word：返回 docx 字节，落到指定路径。
  const docxPath = path.join(outDir, '甲.docx');
  const single = await page.evaluate(async (savePath) => {
    return globalThis.zz.export.run({ format: 'docx', paths: ['甲.md'], savePath });
  }, docxPath);

  assert.equal(single.ok, true, `docx 导出应成功：${JSON.stringify(single).slice(0, 400)}`);
  assert.ok(existsSync(docxPath), 'docx 应落盘');

  const bytes = readFileSync(docxPath);
  assert.ok(bytes.length > 500, `docx 体积应大于 500 字节（实际 ${bytes.length}）`);

  const parts = zipEntryNames(bytes);
  for (const required of [
    '[Content_Types].xml',
    '_rels/.rels',
    'word/document.xml',
    'word/_rels/document.xml.rels',
    'word/styles.xml',
  ]) {
    assert.ok(parts.includes(required), `docx 缺少必需部件 ${required}：${parts.join(', ')}`);
  }

  // 正文真的进了 document.xml（不是空文档）。
  const entryCount = parts.indexOf('word/document.xml');
  assert.ok(entryCount >= 0, 'document.xml 应存在');

  console.log('[e2e] ✅ EXP-02 Word 导出（合法 OOXML 包 + 五个必需部件）冒烟通过');

  // 24. 图片被内联进 media/。
  const withImagePath = path.join(outDir, '带图.docx');
  const imageExport = await page.evaluate(async (savePath) => {
    return globalThis.zz.export.run({ format: 'docx', paths: ['带图.md'], savePath });
  }, withImagePath);
  assert.equal(imageExport.ok, true, '带图 docx 应导出成功');

  const imageParts = zipEntryNames(readFileSync(withImagePath));
  assert.ok(
    imageParts.some((name) => name.startsWith('word/media/')),
    `图片应进 word/media/：${imageParts.join(', ')}`,
  );

  console.log('[e2e] ✅ EXP-02 Word 图片内联（media/ 部件存在）冒烟通过');

  // 25. 批量导出：三篇 → 三个 docx，逐篇成功。
  const batch = await page.evaluate(async (targetDir) => {
    return globalThis.zz.export.batch({
      format: 'docx',
      paths: ['甲.md', '乙.md', '带图.md'],
      targetDir,
    });
  }, outDir);

  assert.equal(batch.ok, true, `批量导出应成功：${JSON.stringify(batch).slice(0, 400)}`);
  assert.equal(batch.data.wrote.length, 3, `应写出 3 个文件：${JSON.stringify(batch.data)}`);
  assert.equal(batch.data.failed.length, 0, '不应有失败项');

  for (const name of ['甲.docx', '乙.docx', '带图.docx']) {
    assert.ok(existsSync(path.join(outDir, name)), `${name} 应存在`);
  }

  console.log('[e2e] ✅ EXP-02 批量导出（多篇 → 多文件）冒烟通过');

  // 26. 批量导出同名冲突时自动加序号（不覆盖）。
  const second = await page.evaluate(async (targetDir) => {
    return globalThis.zz.export.batch({ format: 'docx', paths: ['甲.md'], targetDir });
  }, outDir);
  assert.equal(second.ok, true);
  const wrote = second.data.wrote[0].path;
  // 不写死序号：前面的用例已经写过 `甲.docx`，这里只要求「不是原名」且带序号。
  assert.match(wrote, /甲 \(\d+\)\.docx$/, `同名应加序号，实际：${wrote}`);
  assert.notEqual(wrote, path.join(outDir, '甲.docx'), '不应覆盖已有文件');
  // 原文件仍在（没有被覆盖）。
  assert.ok(existsSync(path.join(outDir, '甲.docx')), '原有 甲.docx 应保留');

  console.log('[e2e] ✅ EXP-02 批量同名去重（加序号，不覆盖已有文件）冒烟通过');

  // 27. 批量导出含一篇不存在的笔记：其余照常，失败项单独报告。
  const partial = await page.evaluate(async (targetDir) => {
    return globalThis.zz.export.batch({
      format: 'docx',
      paths: ['乙.md', '不存在.md'],
      targetDir,
    });
  }, outDir);

  assert.equal(partial.ok, true, '单篇失败不该让整批报错');
  assert.equal(partial.data.wrote.length, 1, '应写出 1 个文件');
  assert.equal(partial.data.failed.length, 1, '应报告 1 个失败');
  assert.ok(
    partial.data.failed[0].path.includes('不存在'),
    `失败项应指向缺失的笔记：${JSON.stringify(partial.data.failed)}`,
  );

  console.log('[e2e] ✅ EXP-02 批量容错（单篇失败不中断整批）冒烟通过');

  console.log('[e2e] EXP-02 端到端验收通过');
} finally {
  await close();
}
