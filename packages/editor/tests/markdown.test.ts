import { describe, expect, it } from 'vitest';

import {
  changedBlocks,
  describeBlocks,
  detectEol,
  findFrontmatter,
  parseMarkdown,
  serializeDocument,
  stringifyMarkdown,
} from '../src/markdown';

/** 往返：解析后不做任何编辑，直接序列化。 */
function roundtrip(markdown: string): string {
  return serializeDocument(parseMarkdown(markdown));
}

describe('parseMarkdown', () => {
  it('记录每个顶层块的范围，且切片拼回等于原文', () => {
    const md = ['# 标题', '', '第一段。', '', '- 甲', '- 乙', ''].join('\n');
    const doc = parseMarkdown(md);

    expect(doc.blocks.length).toBe(3);
    expect(doc.blocks.map((block) => block.type)).toEqual(['heading', 'paragraph', 'list']);
    expect(doc.blocks.map((block) => block.raw)).toEqual(['# 标题', '第一段。', '- 甲\n- 乙']);
    expect(doc.gaps.length).toBe(doc.blocks.length + 1);

    // 缝隙 + 原文切片必须能无损拼回原文档。
    expect(roundtrip(md)).toBe(md);
  });

  it('把 frontmatter 当作第 0 个不透明块', () => {
    const md = ['---', 'title: 测试', 'tags: [a, b]', '---', '', '# 正文', ''].join('\n');
    const doc = parseMarkdown(md);

    expect(doc.blocks[0]).toMatchObject({ index: 0, type: 'frontmatter' });
    expect(doc.blocks[0]!.raw).toBe('---\ntitle: 测试\ntags: [a, b]\n---\n');
    expect(roundtrip(md)).toBe(md);
  });

  it('frontmatter 不会被误解析成 setext 标题', () => {
    const md = '---\ntitle: x\n---\n\n段落\n';
    const doc = parseMarkdown(md);
    expect(doc.blocks.map((block) => block.type)).toEqual(['frontmatter', 'paragraph']);
  });

  it('保留 BOM 与 CRLF', () => {
    const md = '\uFEFF# 标题\r\n\r\n段落\r\n';
    const doc = parseMarkdown(md);
    expect(doc.bom).toBe(true);
    expect(doc.eol).toBe('\r\n');
    expect(roundtrip(md)).toBe(md);
  });

  it('空文档与纯空白文档都能往返', () => {
    for (const md of ['', '\n', '\n\n\n', '   \n']) {
      expect(roundtrip(md)).toBe(md);
    }
  });

  it('只含 frontmatter 没有正文时不报错', () => {
    const md = '---\na: 1\n---\n';
    const doc = parseMarkdown(md);
    expect(doc.blocks.length).toBe(1);
    expect(roundtrip(md)).toBe(md);
  });

  it('文档末尾没有换行也能保住', () => {
    const md = '# 标题\n\n正文没有结尾换行';
    expect(roundtrip(md)).toBe(md);
  });
});

describe('findFrontmatter', () => {
  it('识别 --- 与 ... 两种结束符', () => {
    expect(findFrontmatter('---\na: 1\n---\n')?.end).toBe(13);
    expect(findFrontmatter('---\na: 1\n...\n')?.end).toBe(13);
  });

  it('没有结束符时返回 null', () => {
    expect(findFrontmatter('---\na: 1\n')).toBeNull();
  });

  it('不在首行的 --- 不算 frontmatter', () => {
    expect(findFrontmatter('# t\n\n---\n\na: 1\n')).toBeNull();
  });

  it('跨越 BOM 之后仍能识别', () => {
    const span = findFrontmatter('\uFEFF---\na: 1\n---\n');
    expect(span?.start).toBe(1);
  });
});

describe('detectEol', () => {
  it('识别 LF 与 CRLF', () => {
    expect(detectEol('a\nb')).toBe('\n');
    expect(detectEol('a\r\nb')).toBe('\r\n');
  });
});

describe('serializeDocument', () => {
  it('未编辑时逐字节不变（多种写作风格）', () => {
    const samples = [
      '* 星号列表\n* 第二项\n',
      '_下划线斜体_ 和 __下划线粗体__\n',
      '标题\n====\n\n小标题\n----\n',
      '~~~js\nconst a = 1;\n~~~\n',
      '| 左 | 中 | 右 |\n|:---|:---:|---:|\n| 1 | 2 | 3 |\n',
      '> [!note]\n> 提示块\n',
      '[[双链]] 与 ![[图.png|300]]\n',
      '用 `代码` 和 **粗体**\n',
    ];
    for (const md of samples) {
      expect(roundtrip(md)).toBe(md);
    }
  });

  it('只替换指定块，其它块逐字节不动', () => {
    const md = ['# 标题', '', '第一段。', '', '- 甲', '- 乙', ''].join('\n');
    const doc = parseMarkdown(md);
    const next = serializeDocument(doc, {
      edits: [{ index: 2, markdown: '- 甲\n- 丙\n- 乙' }],
    });

    expect(next).toBe(['# 标题', '', '第一段。', '', '- 甲', '- 丙', '- 乙', ''].join('\n'));
    // 标题块与段落块保持原样。
    expect(next).toContain('# 标题\n\n第一段。');
  });

  it('替换块不会影响块间缝隙的原始空白', () => {
    const md = 'A\n\n\n\nB\n';
    const doc = parseMarkdown(md);
    const next = serializeDocument(doc, { edits: [{ index: 1, markdown: 'C' }] });
    expect(next).toBe('A\n\n\n\nC\n');
  });

  it('块序号越界时报错', () => {
    const doc = parseMarkdown('A\n');
    expect(() => serializeDocument(doc, { edits: [{ index: 99, markdown: 'x' }] })).toThrow(/越界/);
  });

  it('append 时按文档的行尾风格插入', () => {
    const md = '# 标题\r\n';
    const doc = parseMarkdown(md);
    const next = serializeDocument(doc, { appended: ['新段落'] });
    expect(next).toBe('# 标题\r\n\r\n新段落');
  });
});

describe('describeBlocks', () => {
  it('标出被编辑的块', () => {
    const doc = parseMarkdown('# A\n\nB\n');
    const status = describeBlocks(doc, { edits: [{ index: 1, markdown: 'C' }] });
    expect(status).toEqual([
      { index: 0, type: 'heading', edited: false, text: '# A' },
      { index: 1, type: 'paragraph', edited: true, text: 'C' },
    ]);
  });
});

describe('changedBlocks', () => {
  it('没有变化时返回空数组', () => {
    const md = '# A\n\nB\n';
    expect(changedBlocks(parseMarkdown(md), md)).toEqual([]);
  });

  it('只报告真正变化的块', () => {
    const doc = parseMarkdown('# A\n\nB\n\nC\n');
    expect(changedBlocks(doc, '# A\n\nB2\n\nC\n')).toEqual([1]);
  });
});

describe('stringifyMarkdown', () => {
  it('规范化新建内容，且不带结尾换行', () => {
    expect(stringifyMarkdown('*   a\n*   b')).toBe('- a\n- b');
    expect(stringifyMarkdown('# 标题\n\n')).toBe('# 标题');
  });
});
