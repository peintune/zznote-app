/**
 * 各来源导入器（IMP-02）。
 *
 * 重点验「转换正确性」与「计划/执行的正确性」，而不是重复测框架
 * （冲突、进度、取消在 `execute.test.ts` 已覆盖）。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { docxImporter, docxToMarkdown, paragraphToLines } from '../src/docx-importer';
import { htmlImporter } from '../src/html-importer';
import { normalizeAttachmentDir, readObsidianConfig } from '../src/obsidian-importer';
import { pdfImporter, pdfPlaceholder } from '../src/pdf-importer';
import { cleanup, makeContext, makeSourceDir, memoryTarget } from './helpers';
import type { ImportEvent, TargetFs } from '../src/types';

afterEach(cleanup);

/** 收集事件流，返回最后的报告。 */
async function runAll(stream: AsyncIterable<ImportEvent>) {
  let report: Extract<ImportEvent, { type: 'done' }>['report'] | null = null;
  for await (const event of stream) {
    if (event.type === 'done') report = event.report;
  }
  return report;
}

/** 内存目标里带二进制的版本（docx/pdf 要写附件）。 */
function binaryTarget(): TargetFs & { texts: Map<string, string>; binaries: Map<string, number> } {
  const target = memoryTarget();
  return target;
}

/** 造一个最小 docx（store 模式 zip）。 */
function makeDocx(entries: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  const crc = (buf: Buffer): number => {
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

  return new Uint8Array(Buffer.concat([...locals, centralBuf, end]));
}

describe('htmlImporter', () => {
  it('scan 识别主文档与 _files 资源', async () => {
    const root = makeSourceDir({
      'page.html': '<html><head><title>t</title></head><body><p>正文</p></body></html>',
      'page_files/a.png': 'png',
      'page_files/b.jpg': 'jpg',
      'page_files/unrelated.xyz': 'skip',
      'readme.txt': 'not html',
    });
    const target = memoryTarget();
    const plan = await htmlImporter.scan(makeContext(root, target));

    expect(plan.stats.notes).toBe(1);
    // 只收 _files 里的图片，不收 .xyz
    expect(plan.stats.attachments).toBe(2);
    expect(plan.items.every((item) => !item.source.endsWith('.xyz'))).toBe(true);
  });

  it('没有 _files 目录时给警告', async () => {
    const root = makeSourceDir({ 'a.html': '<p>x</p>' });
    const target = memoryTarget();
    const plan = await htmlImporter.scan(makeContext(root, target));
    expect(plan.warnings.some((w) => w.includes('_files'))).toBe(true);
  });

  it('没有 HTML 时抛错', async () => {
    const root = makeSourceDir({ 'a.txt': 'x' });
    await expect(htmlImporter.scan(makeContext(root, memoryTarget()))).rejects.toThrow(/没有 HTML/);
  });

  it('run 把 HTML 转成 Markdown 写入', async () => {
    const root = makeSourceDir({
      'page.html':
        '<html><head><title>文章</title></head><body><h1>大标题</h1><p>正文段落</p></body></html>',
    });
    const target = memoryTarget();
    const ctx = makeContext(root, target);
    const plan = await htmlImporter.scan(ctx);
    const report = await runAll(htmlImporter.run(plan, ctx));

    expect(report?.stats.ok).toBe(1);
    const written = target.texts.get('导入/x/page.md') ?? '';
    expect(written).toContain('# 大标题');
    expect(written).toContain('正文段落');
    // html 导入器会补 frontmatter
    expect(written).toContain('imported: html@');
  });
});

describe('docxToMarkdown', () => {
  it('标题与段落', () => {
    const docx = makeDocx({
      'word/document.xml':
        '<w:body>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>正文</w:t></w:r></w:p>' +
        '</w:body>',
    });
    const md = docxToMarkdown(docx);
    expect(md).toContain('# 标题');
    expect(md).toContain('正文');
  });

  it('列表项转 -', () => {
    const docx = makeDocx({
      'word/document.xml':
        '<w:body><w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>条目</w:t></w:r></w:p></w:body>',
    });
    expect(docxToMarkdown(docx)).toContain('- 条目');
  });

  it('没有段落时抛错', () => {
    const docx = makeDocx({ 'word/document.xml': '<w:body></w:body>' });
    expect(() => docxToMarkdown(docx)).toThrow();
  });
});

describe('paragraphToLines', () => {
  it('标题后带空行', () => {
    expect(paragraphToLines({ text: '标题', heading: 2, list: false })).toEqual(['## 标题', '']);
  });

  it('列表项不带空行', () => {
    expect(paragraphToLines({ text: '条目', heading: 0, list: true })).toEqual(['- 条目']);
  });

  it('普通段落', () => {
    expect(paragraphToLines({ text: '正文', heading: 0, list: false })).toEqual(['正文', '']);
  });

  it('空文本返回空数组', () => {
    expect(paragraphToLines({ text: '   ', heading: 0, list: false })).toEqual([]);
  });
});

describe('docxImporter', () => {
  it('scan 找到 docx 并给出目标 md 路径', async () => {
    const root = makeSourceDir({ 'a.txt': 'x' });
    const docxBytes = makeDocx({
      'word/document.xml': '<w:body><w:p><w:r><w:t>内容</w:t></w:r></w:p></w:body>',
    });
    // 写一个真实的 docx 文件。
    const fs = await import('node:fs');
    fs.writeFileSync(`${root}/doc.docx`, docxBytes);

    const target = memoryTarget();
    const plan = await docxImporter.scan(makeContext(root, target));
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]?.targetPath).toBe('导入/x/doc.md');
    expect(plan.items[0]?.kind).toBe('note');
  });

  it('没有 docx 时抛错', async () => {
    const root = makeSourceDir({ 'a.txt': 'x' });
    await expect(docxImporter.scan(makeContext(root, memoryTarget()))).rejects.toThrow(
      /没有 \.docx/,
    );
  });

  it('run 把 docx 转成 Markdown', async () => {
    const root = makeSourceDir({});
    const docxBytes = makeDocx({
      'word/document.xml':
        '<w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>合同</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>甲方</w:t></w:r></w:p></w:body>',
    });
    const fs = await import('node:fs');
    fs.writeFileSync(`${root}/合同.docx`, docxBytes);

    const target = memoryTarget();
    const ctx = makeContext(root, target);
    const plan = await docxImporter.scan(ctx);
    const report = await runAll(docxImporter.run(plan, ctx));

    expect(report?.stats.ok).toBe(1);
    const written = target.texts.get('导入/x/合同.md') ?? '';
    expect(written).toContain('# 合同');
    expect(written).toContain('甲方');
  });
});

describe('pdfPlaceholder', () => {
  it('包含原件名与大小', () => {
    const text = pdfPlaceholder('年报.pdf', 2048);
    expect(text).toContain('年报');
    expect(text).toContain('年报.pdf');
    expect(text).toContain('2.0 KB');
  });

  it('说明为什么没有正文', () => {
    expect(pdfPlaceholder('a.pdf', 100)).toContain('文字抽取');
  });
});

describe('pdfImporter', () => {
  it('scan 同时产出 PDF 附件与占位笔记', async () => {
    const root = makeSourceDir({ 'a.pdf': '%PDF-1.4 fake' });
    const target = memoryTarget();
    const plan = await pdfImporter.scan(makeContext(root, target));

    expect(plan.items).toHaveLength(2);
    expect(plan.items.find((item) => item.kind === 'attachment')?.targetPath).toBe('导入/x/a.pdf');
    expect(plan.items.find((item) => item.kind === 'note')?.targetPath).toBe('导入/x/a.md');
  });

  it('run 复制 PDF 并写占位笔记', async () => {
    const root = makeSourceDir({ 'a.pdf': '%PDF-1.4 fake content' });
    const target = binaryTarget();
    const ctx = makeContext(root, target);
    const plan = await pdfImporter.scan(ctx);
    const report = await runAll(pdfImporter.run(plan, ctx));

    expect(report?.stats.ok).toBe(2);
    expect(target.binaries.get('导入/x/a.pdf')).toBeGreaterThan(0);
    expect(target.texts.get('导入/x/a.md')).toContain('占位笔记');
  });

  it('没有 pdf 时抛错', async () => {
    const root = makeSourceDir({ 'a.txt': 'x' });
    await expect(pdfImporter.scan(makeContext(root, memoryTarget()))).rejects.toThrow(/没有 \.pdf/);
  });
});

describe('obsidian', () => {
  it('读不到配置时用默认值', async () => {
    const root = makeSourceDir({ 'a.md': '# a' });
    const config = await readObsidianConfig(makeContext(root, memoryTarget()));
    expect(config.attachmentFolderPath).toBe('');
  });

  it('读 app.json 的附件目录', async () => {
    const root = makeSourceDir({
      '.obsidian/app.json': JSON.stringify({
        attachmentFolderPath: '/附件',
        attachmentFolderInSubfolder: true,
      }),
      'a.md': '# a',
    });
    const config = await readObsidianConfig(makeContext(root, memoryTarget()));
    expect(config.attachmentFolderPath).toBe('/附件');
    expect(config.attachmentFolderInSubfolder).toBe(true);
  });

  it('配置损坏时退回默认值', async () => {
    const root = makeSourceDir({ '.obsidian/app.json': '{ 坏 json' });
    const config = await readObsidianConfig(makeContext(root, memoryTarget()));
    expect(config.attachmentFolderPath).toBe('');
  });

  it('normalizeAttachmentDir 只接受绝对形式', () => {
    expect(normalizeAttachmentDir('/附件')).toBe('附件/');
    expect(normalizeAttachmentDir('/a/b/')).toBe('a/b/');
    // 相对形式无法在批量导入时确定基准，退回空（不收附件）
    expect(normalizeAttachmentDir('附件')).toBe('');
    expect(normalizeAttachmentDir('')).toBe('');
  });

  it('scan 保留目录结构并跳过 .obsidian', async () => {
    const root = makeSourceDir({
      '.obsidian/app.json': JSON.stringify({ attachmentFolderPath: '/assets' }),
      'notes/a.md': '# a',
      'notes/deep/b.md': '# b',
      'assets/p.png': 'png',
    });
    const target = memoryTarget();
    const plan = await (
      await import('../src/obsidian-importer')
    ).obsidianImporter.scan(makeContext(root, target, '导入/obs'));

    const paths = plan.items.map((item) => item.targetPath).sort();
    expect(paths).toEqual([
      '导入/obs/assets/p.png',
      '导入/obs/notes/a.md',
      '导入/obs/notes/deep/b.md',
    ]);
    expect(paths.some((path) => path.includes('.obsidian'))).toBe(false);
  });
});
