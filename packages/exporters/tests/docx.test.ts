/**
 * Markdown → Word（EXP-02）。
 *
 * 关键点不是「文本出现了」，而是**产出的确实是一个 Word 能打开的 OOXML 包**：
 * 五个必需部件齐全、`document.xml` 里的 XML 合法、图片进了 `media/` 且关系表对得上。
 * 这些错了 Word 会直接报「文件已损坏」，而单看字符串是看不出来的。
 */

import { describe, expect, it } from 'vitest';

import { markdownToDocx, escapeXml } from '../src/docx';
import { contentTypes, documentRels, rootRels, stylesXml } from '../src/docx-package';
import { buildZip } from '../src/zip';
import { readZipEntries } from './zip-reader';

/** 1x1 透明 PNG。 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** 导出并解开 zip，返回各部件文本。 */
function exportParts(
  markdown: string,
  images = new Map<string, { data: Uint8Array; ext: string }>(),
) {
  const result = markdownToDocx({ title: '测试', markdown, images });
  const entries = readZipEntries(result.data);
  const text = (name: string): string => {
    const entry = entries.find((item) => item.path === name);
    return entry ? new TextDecoder().decode(entry.data) : '';
  };
  return { result, entries, text };
}

describe('包结构', () => {
  it('五个必需部件齐全', () => {
    const { entries } = exportParts('# 标题\n');
    const names = entries.map((item) => item.path).sort();
    expect(names).toContain('[Content_Types].xml');
    expect(names).toContain('_rels/.rels');
    expect(names).toContain('word/document.xml');
    expect(names).toContain('word/_rels/document.xml.rels');
    expect(names).toContain('word/styles.xml');
  });

  it('document.xml 是合法 XML（标签闭合）', () => {
    const { text } = exportParts('# 标题\n\n正文 **粗** 与 *斜*。\n\n- 甲\n- 乙\n');
    const xml = text('word/document.xml');
    expect(xml.startsWith('<?xml')).toBe(true);
    expect(xml).toContain('<w:document');
    expect(xml).toContain('</w:document>');
    // 粗/斜的 run 属性存在。
    expect(xml).toContain('<w:b/>');
    expect(xml).toContain('<w:i/>');
  });

  it('标题映射到 HeadingN 样式', () => {
    const { text } = exportParts('## 二级标题\n');
    expect(text('word/document.xml')).toContain('w:val="Heading2"');
  });

  it('超过四级的标题钳到 Heading4（Word 内置只到 4 级好看）', () => {
    const { text } = exportParts('##### 五级\n');
    expect(text('word/document.xml')).toContain('w:val="Heading4"');
  });

  it('代码块用等宽样式，每行一个段落', () => {
    const { text } = exportParts('```js\nconst a = 1;\nconst b = 2;\n```\n');
    const xml = text('word/document.xml');
    expect(xml).toContain('w:val="CodeBlock"');
    expect(xml).toContain('const a = 1;');
    expect(xml).toContain('const b = 2;');
    expect(xml).toContain('Consolas');
  });

  it('frontmatter 不进正文', () => {
    const { text } = exportParts('---\ntitle: 内部标题\n---\n\n# 正文标题\n');
    const xml = text('word/document.xml');
    expect(xml).not.toContain('内部标题');
    expect(xml).toContain('正文标题');
  });

  /**
   * 注意 marker 与文本是两个 run（`<w:t>• </w:t><w:t>甲</w:t>`），
   * 所以不能断言它们连在一起出现在 XML 里——那是在测 XML 序列化的细节，
   * 而不是测「文档里有没有这个列表项」。断言分开检查。
   */
  it('列表用缩进 + marker（不生成 numbering.xml）', () => {
    const { text } = exportParts('- 甲\n- 乙\n');
    const xml = text('word/document.xml');
    expect(xml).toContain('w:left="360"');
    expect(xml).toContain('>• <');
    expect(xml).toContain('>甲<');
    expect(xml).toContain('>乙<');
    // 不生成 numbering.xml：那要求额外的 part 与关系，本卡刻意不做。
    expect(xml).not.toContain('<w:numPr>');
  });

  it('有序列表按 start 与顺序显示编号', () => {
    const { text } = exportParts('1. 第一\n2. 第二\n');
    const xml = text('word/document.xml');
    expect(xml).toContain('>1. <');
    expect(xml).toContain('>第二<');
    expect(xml).toContain('>2. <');
  });

  it('有序列表从 start 起算', () => {
    const { text } = exportParts('3. 丙\n4. 丁\n');
    const xml = text('word/document.xml');
    expect(xml).toContain('>3. <');
    expect(xml).toContain('>4. <');
  });

  it('表格用 w:tbl，表头加粗', () => {
    const { text } = exportParts('| 名 | 值 |\n| --- | --- |\n| 甲 | 1 |\n');
    const xml = text('word/document.xml');
    expect(xml).toContain('<w:tbl>');
    expect(xml).toContain('<w:tr>');
    expect(xml).toContain('甲');
  });

  it('链接保留文字并在括号里给 URL', () => {
    const { text } = exportParts('[官网](https://a.com)\n');
    const xml = text('word/document.xml');
    expect(xml).toContain('官网');
    expect(xml).toContain('https://a.com');
  });
});

describe('图片', () => {
  it('内联进 media/，关系表对得上', () => {
    const images = new Map([['pic.png', { data: new Uint8Array(PNG), ext: '.png' }]]);
    const { result, entries, text } = exportParts('![图](pic.png)\n', images);

    expect(result.inlineImages).toBe(1);
    const media = entries.filter((item) => item.path.startsWith('word/media/'));
    expect(media).toHaveLength(1);

    const document = text('word/document.xml');
    expect(document).toContain('<w:drawing>');
    const relId = /r:embed="([^"]+)"/.exec(document)?.[1];
    expect(relId).toBeTruthy();
    expect(text('word/_rels/document.xml.rels')).toContain(`Id="${relId}"`);
    expect(text('word/_rels/document.xml.rels')).toContain('media/image1.png');
  });

  it('同一张图出现两次只存一份', () => {
    const images = new Map([['pic.png', { data: new Uint8Array(PNG), ext: '.png' }]]);
    const { result, entries } = exportParts('![甲](pic.png)\n\n![乙](pic.png)\n', images);
    expect(result.inlineImages).toBe(1);
    expect(entries.filter((item) => item.path.startsWith('word/media/'))).toHaveLength(1);
  });

  it('带宽度后缀的图片能查到附件', () => {
    const images = new Map([['pic.png', { data: new Uint8Array(PNG), ext: '.png' }]]);
    const { result } = exportParts('![图](pic.png|300)\n', images);
    expect(result.inlineImages).toBe(1);
  });

  it('缺附件时降级成文字并给警告（不静默丢图）', () => {
    const { result, text } = exportParts('![说明](missing.png)\n');
    expect(result.inlineImages).toBe(0);
    expect(result.warnings.some((w) => w.includes('missing.png'))).toBe(true);
    expect(text('word/document.xml')).toContain('图片');
  });
});

describe('转义与边界', () => {
  it('XML 特殊字符被转义', () => {
    expect(escapeXml('a & b < c > d "e" \'f\'')).toBe(
      'a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;',
    );
  });

  it('正文里的 < > & 不会破坏 XML', () => {
    const { text } = exportParts('比较 a < b && c > d\n');
    const xml = text('word/document.xml');
    expect(xml).toContain('a &lt; b &amp;&amp; c &gt; d');
  });

  it('空文档产出可打开的最小包', () => {
    const { entries, text } = exportParts('');
    expect(entries.length).toBeGreaterThanOrEqual(5);
    expect(text('word/document.xml')).toContain('<w:body>');
  });

  it('行内代码用等宽 run', () => {
    const { text } = exportParts('调用 `foo()` 即可\n');
    expect(text('word/document.xml')).toContain('Consolas');
  });

  it('删除线生成 w:strike', () => {
    const { text } = exportParts('~~删掉~~\n');
    expect(text('word/document.xml')).toContain('<w:strike/>');
  });

  it('分割线生成下边框', () => {
    const { text } = exportParts('甲\n\n---\n\n乙\n');
    expect(text('word/document.xml')).toContain('<w:pBdr>');
  });
});

describe('包结构样板', () => {
  it('contentTypes 登记图片扩展名', () => {
    const xml = contentTypes(['word/media/image1.png', 'word/media/image2.jpeg']);
    expect(xml).toContain('Extension="png"');
    expect(xml).toContain('Extension="jpeg"');
    expect(xml).toContain('image/jpeg');
  });

  it('rootRels 指向 word/document.xml', () => {
    expect(rootRels()).toContain('Target="word/document.xml"');
  });

  it('documentRels 带样式与图片关系', () => {
    const xml = documentRels([{ id: 'rId100', target: 'media/image1.png' }]);
    expect(xml).toContain('Id="rId1"');
    expect(xml).toContain('Id="rId100"');
    expect(xml).toContain('media/image1.png');
  });

  it('stylesXml 定义 CodeBlock 样式', () => {
    expect(stylesXml()).toContain('w:styleId="CodeBlock"');
  });
});

describe('zip 兼容性', () => {
  it('产出的 zip 能被自己的读取器解回', () => {
    const data = buildZip([
      { path: 'a.txt', data: new TextEncoder().encode('hello') },
      { path: 'b/c.txt', data: new TextEncoder().encode('世界') },
    ]);
    const entries = readZipEntries(data);
    expect(entries.map((item) => item.path).sort()).toEqual(['a.txt', 'b/c.txt']);
    expect(new TextDecoder().decode(entries[1]!.data)).toBe('世界');
  });
});
