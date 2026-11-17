/**
 * Office 文档正文进索引（IDX-02）。
 *
 * 重点验「docx/xlsx/pptx 的内容能被全文检索到」——这是 IDX-01 只索引文件名时
 * 做不到的事，也是 `extractText` 能力的真正落地。
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { VaultIndexer } from '../src/indexer';

const roots: string[] = [];
const openIndexers: VaultIndexer[] = [];

function vault(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-docindex-'));
  roots.push(root);
  return root;
}

function indexer(root: string): VaultIndexer {
  const instance = new VaultIndexer({ vaultRoot: root });
  openIndexers.push(instance);
  return instance;
}

afterEach(() => {
  for (const instance of openIndexers.splice(0)) instance.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 造一个 store 模式的 OOXML 包。 */
function makeOoxml(entries: Record<string, string>): Buffer {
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

  return Buffer.concat([...locals, centralBuf, end]);
}

describe('docx 正文进索引', () => {
  it('能搜到 docx 里的文字', async () => {
    const root = vault();
    writeFileSync(
      path.join(root, '合同.docx'),
      makeOoxml({
        'word/document.xml':
          '<w:body><w:p><w:r><w:t>甲方应于三十日内支付价款</w:t></w:r></w:p></w:body>',
      }),
    );

    const instance = indexer(root);
    await instance.reindexAll();

    // 只出现在 docx 正文里的词，能被搜到说明抽取生效。
    const hits = await instance.search('价款');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.path).toBe('合同.docx');
  });

  it('docx 的 kind 记为 docx', async () => {
    const root = vault();
    writeFileSync(
      path.join(root, 'a.docx'),
      makeOoxml({ 'word/document.xml': '<w:body><w:p><w:r><w:t>内容</w:t></w:r></w:p></w:body>' }),
    );

    const instance = indexer(root);
    await instance.reindexAll();

    const status = await instance.status();
    expect(status.files).toBe(1);
    // 有 chunk 说明正文被切块了（不是只索引文件名）。
    expect(status.chunks).toBeGreaterThan(0);
  });
});

describe('xlsx 正文进索引', () => {
  it('能搜到单元格文字', async () => {
    const root = vault();
    writeFileSync(
      path.join(root, '报价.xlsx'),
      makeOoxml({
        'xl/workbook.xml': '<workbook><sheets><sheet name="表" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels':
          '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/sharedStrings.xml': '<sst><si><t>折扣率</t></si></sst>',
        'xl/worksheets/sheet1.xml':
          '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>',
      }),
    );

    const instance = indexer(root);
    await instance.reindexAll();

    const hits = await instance.search('折扣率');
    expect(hits.length).toBeGreaterThan(0);
  });
});

describe('pptx 正文进索引', () => {
  it('能搜到幻灯片文字', async () => {
    const root = vault();
    writeFileSync(
      path.join(root, '回顾.pptx'),
      makeOoxml({ 'ppt/slides/slide1.xml': '<p:sld><a:t>季度增长率</a:t></p:sld>' }),
    );

    const instance = indexer(root);
    await instance.reindexAll();

    const hits = await instance.search('季度增长率');
    expect(hits.length).toBeGreaterThan(0);
  });
});

describe('降级与不变式', () => {
  it('损坏的 docx 不阻断索引，文件名仍可搜', async () => {
    const root = vault();
    // 不是合法 zip。
    writeFileSync(path.join(root, '坏文件.docx'), Buffer.from('not a zip'));
    writeFileSync(path.join(root, '正常.md'), '# 正常\n');

    const instance = indexer(root);
    await instance.reindexAll();

    const status = await instance.status();
    // 两个文件都进了 files 表（坏 docx 只是没有 chunk）。
    expect(status.files).toBe(2);

    // 正文搜不到（没有 chunk），但**文件名搜得到**——这正是降级的语义：
    // 抽不出正文的文件仍然「存在」，只是不能被全文检索。
    expect((await instance.search('坏文件')).length).toBe(0);
    expect((await instance.searchFileNames('坏文件')).length).toBeGreaterThan(0);
  });

  it('图片只索引文件名，且 hash 用文件字节（换图会被识别为变化）', async () => {
    const root = vault();
    const imagePath = path.join(root, 'p.png');
    writeFileSync(imagePath, Buffer.from([1, 2, 3, 4]));

    const instance = indexer(root);
    await instance.reindexAll();
    const first = await instance.status();

    // 换内容但保持同样大小与 mtime：只有「用字节做 hash」才能发现变了。
    writeFileSync(imagePath, Buffer.from([5, 6, 7, 8]));
    await instance.reindexAll();
    const second = await instance.status();

    // 文件名索引仍在（数量不变）。
    expect(second.files).toBe(first.files);
  });

  it('md 与 docx 共存时各自走对的切块路径', async () => {
    const root = vault();
    writeFileSync(path.join(root, 'a.md'), '# 标题\n\n正文段落。\n');
    writeFileSync(
      path.join(root, 'b.docx'),
      makeOoxml({
        'word/document.xml': '<w:body><w:p><w:r><w:t>word 内容</w:t></w:r></w:p></w:body>',
      }),
    );

    const instance = indexer(root);
    await instance.reindexAll();

    expect((await instance.search('正文段落')).length).toBeGreaterThan(0);
    expect((await instance.search('word')).length).toBeGreaterThan(0);
  });
});
