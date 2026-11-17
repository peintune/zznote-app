/**
 * OOXML 的边界与降级路径。
 *
 * 拆出来的原因：`ooxml.test.ts` 超过 400 行上限，而「正常格式能解析」
 * 与「坏 zip / 加密条目 / 缺 rels 时怎么办」是两类关注点。
 *
 * 这里的用例都**故意构造畸形输入**：真实世界的 Office 文件确实会出现
 * 加密、签名损坏、缺少 rels 映射这类情况，导入时不能整个失败。
 */

import { describe, expect, it } from 'vitest';

import { extractByExtension, extractXlsx, parseDocxXml, parseSheetXml } from '../src/ooxml';
import { unzip } from '../src/ooxml-zip';

/** 组装一个 store 模式的 zip（与主测试文件同构，重复 20 行换取两个文件各自可读）。 */
function pack(entries: Record<string, string>): Uint8Array {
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

describe('边界与降级路径', () => {
  it('加密条目被跳过并给警告', () => {
    // 手工造一个「通用标志位 0x1（加密）」的 zip。
    const zip = pack({ 'a.txt': 'x' });
    // 本地头偏移 6 是通用标志（小端 2 字节）。
    zip[6] = 0x01;
    // 中央目录项也要改（找到中央目录签名）。
    for (let i = 0; i < zip.length - 4; i += 1) {
      if (zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 0x01 && zip[i + 3] === 0x02) {
        zip[i + 8] = 0x01;
        break;
      }
    }
    const { files, warnings } = unzip(zip);
    expect(files).toHaveLength(0);
    expect(warnings.some((w) => w.includes('加密'))).toBe(true);
  });

  it('不支持的压缩方法被跳过并警告', () => {
    const zip = pack({ 'a.txt': 'x' });
    // 压缩方法字段在本地头偏移 8（小端 2 字节），改成 12（bzip2）。
    zip[8] = 12;
    for (let i = 0; i < zip.length - 4; i += 1) {
      if (zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 0x01 && zip[i + 3] === 0x02) {
        zip[i + 10] = 12;
        break;
      }
    }
    const { files, warnings } = unzip(zip);
    expect(files).toHaveLength(0);
    expect(warnings.some((w) => w.includes('不支持'))).toBe(true);
  });

  it('中央目录签名异常时停止解析并给警告', () => {
    const zip = pack({ 'a.txt': 'x', 'b.txt': 'y' });
    // 破坏第二个中央目录项的签名。
    const positions: number[] = [];
    for (let i = 0; i < zip.length - 4; i += 1) {
      if (zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 0x01 && zip[i + 3] === 0x02) {
        positions.push(i);
      }
    }
    expect(positions.length).toBeGreaterThanOrEqual(2);
    zip[positions[1]!] = 0xff;

    const { warnings } = unzip(zip);
    expect(warnings.some((w) => w.includes('签名异常'))).toBe(true);
  });

  it('本地头签名异常时跳过该条目', () => {
    const zip = pack({ 'a.txt': 'x' });
    // 本地头签名在最开头。
    zip[0] = 0xff;
    const { files, warnings } = unzip(zip);
    expect(files).toHaveLength(0);
    expect(warnings.some((w) => w.includes('本地头'))).toBe(true);
  });

  it('docx 标题层级按 HeadingN 取，超过 6 截到 6', () => {
    const xml = '<w:p><w:pPr><w:pStyle w:val="Heading9"/></w:pPr><w:r><w:t>深</w:t></w:r></w:p>';
    // Markdown 只有 6 级标题，Heading9 被夹到 6。
    expect(parseDocxXml(xml).paragraphs[0]?.heading).toBe(6);
  });

  it('xlsx 缺 rels 时按顺序猜 sheetN.xml', () => {
    const zip = pack({
      'xl/workbook.xml': '<workbook><sheets><sheet name="表"/></sheets></workbook>',
      'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>',
    });
    const result = extractXlsx(zip);
    expect(result.sheets[0]?.name).toBe('表');
    expect(result.sheets[0]?.rows).toEqual([['1']]);
  });

  it('xlsx 没有工作表时给警告', () => {
    const zip = pack({ 'xl/workbook.xml': '<workbook><sheets></sheets></workbook>' });
    expect(extractXlsx(zip).warnings.some((w) => w.includes('没有可读'))).toBe(true);
  });

  it('extractByExtension 对未知扩展名抛错', () => {
    expect(() => extractByExtension('.xyz', new Uint8Array())).toThrow(/不支持/);
  });

  it('extractByExtension 不带点也能分派', () => {
    const docx = pack({
      'word/document.xml': '<w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body>',
    });
    expect(extractByExtension('docx', docx).text).toBe('x');
  });

  it('parseSheetXml 的 inlineStr 多 t 拼接', () => {
    const xml =
      '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>前</t><t>后</t></is></c></row></sheetData>';
    expect(parseSheetXml(xml, [])).toEqual([['前后']]);
  });

  it('parseSheetXml 共享字符串下标越界时给空串（整行空则被丢弃）', () => {
    // 越界取到空串后该行变成全空，按「跳过全空行」的规则整行被丢弃。
    // 这比保留一堆空行更贴近真实表格（Excel 常带大量空行）。
    const xml =
      '<sheetData><row r="1"><c r="A1" t="s"><v>99</v></c><c r="B1"><v>7</v></c></row></sheetData>';
    expect(parseSheetXml(xml, ['只有一项'])).toEqual([['', '7']]);
  });

  it('docx 的 w:p 带属性（如 w:pPr 之外的属性）仍能识别', () => {
    const xml = '<w:p w:rsidR="00A1"><w:r><w:t>带属性</w:t></w:r></w:p>';
    expect(parseDocxXml(xml).paragraphs[0]?.text).toBe('带属性');
  });
});
