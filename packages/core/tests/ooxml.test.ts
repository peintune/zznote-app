/**
 * OOXML 解析（PV-03，随实现一起下沉到 core）。
 *
 * 测试用的 docx/xlsx/pptx **由代码现场构造**（用 `@zznote/exporters` 的 `buildZip`），
 * 而不是塞二进制 fixture。理由：
 * - 二进制 fixture 在 review 时看不出内容，改一个字都得重新生成；
 * - 现场构造能精确控制「有没有 sharedStrings」「是不是稀疏表」这些边界。
 *
 * 代价是「不压缩」——`unzip` 的 deflate 分支靠单独的用例覆盖。
 */

import { deflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import {
  columnToIndex,
  decodeEntities,
  extractDocx,
  extractPptx,
  extractXlsx,
  parseDocxXml,
  parseSheetXml,
  stripTags,
} from '../src/ooxml';
import { filesUnder, findFile, unzip } from '../src/ooxml-zip';

/**
 * 组装一个 OOXML 包（store 模式）。
 *
 * 自带 zip 写入器而不是复用 `@zznote/exporters`：依赖方向规则里 `preview` 只依赖
 * `shared`，测试也不能例外（否则守卫就形同虚设）。30 行的写入器换来规则不被绕过。
 */
function pack(entries: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const [path, content] of Object.entries(entries)) {
    const nameBytes = Buffer.from(path, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += 30 + nameBytes.length + data.length;
  }

  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(entries).length;
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...locals, centralBuffer, end]));
}

/** 组装一个 deflate 压缩的 zip（手写，因为 buildZip 只写 store）。 */
function packDeflated(entries: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const [path, content] of Object.entries(entries)) {
    const nameBytes = Buffer.from(path, 'utf8');
    const raw = Buffer.from(content, 'utf8');
    const compressed = deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);

    locals.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += 30 + nameBytes.length + compressed.length;
  }

  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(entries).length;
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...locals, centralBuffer, end]));
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe('unzip', () => {
  it('store 模式能读回内容', () => {
    const zip = pack({ 'a.txt': '你好', 'dir/b.txt': 'world' });
    const { files, warnings } = unzip(zip);

    expect(warnings).toEqual([]);
    expect(files.map((file) => file.path).sort()).toEqual(['a.txt', 'dir/b.txt']);
    expect(new TextDecoder().decode(files.find((f) => f.path === 'a.txt')!.data)).toBe('你好');
  });

  it('deflate 模式能解压', () => {
    const zip = packDeflated({ 'doc.xml': '<root>压缩过的内容</root>' });
    const { files } = unzip(zip);
    expect(new TextDecoder().decode(files[0]!.data)).toBe('<root>压缩过的内容</root>');
  });

  it('目录条目不产出数据', () => {
    const zip = pack({ 'dir/': '', 'dir/a.txt': 'x' });
    const { files } = unzip(zip);
    expect(files.map((file) => file.path)).toEqual(['dir/a.txt']);
  });

  it('非法 zip 抛错', () => {
    expect(() => unzip(new Uint8Array([1, 2, 3]))).toThrow(/不是合法的 zip/);
  });

  it('findFile 大小写不敏感', () => {
    const zip = pack({ 'Word/Document.xml': 'x' });
    const { files } = unzip(zip);
    expect(findFile(files, 'word/document.xml')?.path).toBe('Word/Document.xml');
  });

  it('filesUnder 按前缀过滤', () => {
    const zip = pack({ 'ppt/slides/slide1.xml': 'a', 'ppt/media/x.png': 'b' });
    const { files } = unzip(zip);
    expect(
      filesUnder(files, 'ppt/')
        .map((file) => file.path)
        .sort(),
    ).toEqual(['ppt/media/x.png', 'ppt/slides/slide1.xml']);
  });
});

describe('stripTags / decodeEntities', () => {
  it('去掉标签与注释', () => {
    expect(stripTags('<a><b>x</b><!-- 注释 --></a>')).toBe('x');
  });

  it('反转义常用实体', () => {
    expect(decodeEntities('&lt;a&gt; &amp; &quot;q&quot; &apos;s&apos;')).toBe('<a> & "q" \'s\'');
  });

  it('数字实体', () => {
    expect(decodeEntities('&#65;&#x42;')).toContain('A');
    expect(decodeEntities('&#20013;')).toBe('中');
  });
});

describe('parseDocxXml', () => {
  it('收集段落文本并保留标题层级', () => {
    const xml = `
      <w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>大标题</w:t></w:r></w:p>
        <w:p><w:r><w:t>正文第一段</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>小节</w:t></w:r></w:p>
      </w:body>`;
    const doc = parseDocxXml(xml);

    expect(doc.paragraphs).toHaveLength(3);
    expect(doc.paragraphs[0]).toMatchObject({ text: '大标题', heading: 1 });
    expect(doc.paragraphs[1]).toMatchObject({ text: '正文第一段', heading: 0 });
    expect(doc.paragraphs[2]).toMatchObject({ text: '小节', heading: 2 });
  });

  it('多 run 拼成一段', () => {
    const xml = '<w:p><w:r><w:t>前半</w:t></w:r><w:r><w:t>后半</w:t></w:r></w:p>';
    expect(parseDocxXml(xml).paragraphs[0]?.text).toBe('前半后半');
  });

  it('识别列表项', () => {
    const xml =
      '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>条目</w:t></w:r></w:p>';
    expect(parseDocxXml(xml).paragraphs[0]?.list).toBe(true);
  });

  it('跳过空段落', () => {
    expect(parseDocxXml('<w:p></w:p><w:p><w:r><w:t> </w:t></w:r></w:p>').paragraphs).toHaveLength(
      0,
    );
  });

  it('表格里的文字也会被收集（在 w:p 里）', () => {
    const xml = '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>单元格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
    expect(parseDocxXml(xml).paragraphs[0]?.text).toBe('单元格');
  });

  it('没有段落时给警告', () => {
    expect(parseDocxXml('<w:body></w:body>').warnings.some((w) => w.includes('没有可读'))).toBe(
      true,
    );
  });
});

describe('extractDocx', () => {
  it('从完整包里抽正文', () => {
    const zip = pack({
      '[Content_Types].xml': '<Types/>',
      'word/document.xml':
        '<w:body><w:p><w:r><w:t>第一段</w:t></w:r></w:p><w:p><w:r><w:t>第二段</w:t></w:r></w:p></w:body>',
    });
    const result = extractDocx(zip);
    expect(result.text).toBe('第一段\n第二段');
    expect(result.blocks).toBe(2);
  });

  it('缺 document.xml 时抛错', () => {
    expect(() => extractDocx(pack({ 'x.txt': 'x' }))).toThrow(/document\.xml/);
  });
});

describe('columnToIndex', () => {
  it('单字母与多字母', () => {
    expect(columnToIndex('A')).toBe(0);
    expect(columnToIndex('C')).toBe(2);
    expect(columnToIndex('Z')).toBe(25);
    expect(columnToIndex('AA')).toBe(26);
    expect(columnToIndex('AB')).toBe(27);
  });
});

describe('parseSheetXml', () => {
  const shared = ['名称', '数量', '苹果', '3'];

  it('共享字符串按 t="s" 取', () => {
    const xml = `<sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
      <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row>
    </sheetData>`;
    expect(parseSheetXml(xml, shared)).toEqual([
      ['名称', '数量'],
      ['苹果', '3'],
    ]);
  });

  it('数字与内联字符串', () => {
    const xml = `<sheetData>
      <row r="1"><c r="A1"><v>42</v></c><c r="B1" t="inlineStr"><is><t>内联</t></is></c></row>
    </sheetData>`;
    expect(parseSheetXml(xml, [])).toEqual([['42', '内联']]);
  });

  it('稀疏表补空列', () => {
    const xml =
      '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="D1"><v>4</v></c></row></sheetData>';
    expect(parseSheetXml(xml, [])).toEqual([['1', '', '', '4']]);
  });

  it('全空行被跳过', () => {
    const xml =
      '<sheetData><row r="1"><c r="A1"><v></v></c></row><row r="2"><c r="A2"><v>2</v></c></row></sheetData>';
    expect(parseSheetXml(xml, [])).toEqual([['2']]);
  });
});

describe('extractXlsx', () => {
  it('多工作表按名字输出', () => {
    const zip = pack({
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="一月" sheetId="1" r:id="rId1"/><sheet name="二月" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>甲</t></si><si><t>乙</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>',
      'xl/worksheets/sheet2.xml':
        '<sheetData><row r="1"><c r="A1" t="s"><v>1</v></c></row></sheetData>',
    });

    const result = extractXlsx(zip);
    expect(result.sheets.map((sheet) => sheet.name)).toEqual(['一月', '二月']);
    expect(result.sheets[0]?.rows).toEqual([['甲']]);
    expect(result.sheets[1]?.rows).toEqual([['乙']]);
    expect(result.text).toContain('## 一月');
    expect(result.text).toContain('## 二月');
  });

  it('没有 sharedStrings 时也能读数字', () => {
    const zip = pack({
      'xl/workbook.xml': '<workbook><sheets><sheet name="表" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData>',
    });
    expect(extractXlsx(zip).sheets[0]?.rows).toEqual([['7']]);
  });

  it('缺 workbook.xml 时抛错', () => {
    expect(() => extractXlsx(pack({ 'x.txt': 'x' }))).toThrow(/workbook\.xml/);
  });
});

describe('extractPptx', () => {
  it('按幻灯片序号排序并输出文本', () => {
    const zip = pack({
      'ppt/slides/slide1.xml': '<p:sld><a:t>第一页</a:t></p:sld>',
      'ppt/slides/slide2.xml': '<p:sld><a:t>第二页</a:t><a:t>副标题</a:t></p:sld>',
      'ppt/slides/slide10.xml': '<p:sld><a:t>第十页</a:t></p:sld>',
    });

    const result = extractPptx(zip);
    expect(result.slides[0]).toEqual(['第一页']);
    expect(result.slides[1]).toEqual(['第二页', '副标题']);
    expect(result.slides[2]).toEqual(['第十页']);
    expect(result.text).toContain('## 幻灯片 1');
    expect(result.text).toContain('## 幻灯片 3');
  });

  it('没有幻灯片时抛错', () => {
    expect(() => extractPptx(pack({ 'x.txt': 'x' }))).toThrow(/找不到幻灯片/);
  });
});
