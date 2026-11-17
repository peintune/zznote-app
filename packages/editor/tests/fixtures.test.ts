/**
 * ED-01 验收：Markdown 往返保真。
 *
 * 两条硬指标（手册 04）：
 * 1. 「打开 → 不编辑 → 保存」逐字节不变；
 * 2. 只编辑某一块时，diff 只包含这一块。
 *
 * fixture 放在 `eval/markdown-fixtures/`，一个文件一个场景，方便人工增补。
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseMarkdown, serializeDocument, stringifyMarkdown } from '../src/markdown';

const FIXTURE_DIR = path.join(__dirname, '../../../eval/markdown-fixtures');

const names = readdirSync(FIXTURE_DIR)
  .filter((name) => name.endsWith('.md'))
  .sort();

function read(name: string): string {
  // 用 buffer 读，避免任何编码规范化；UTF-8 解码后与磁盘字节一致。
  return readFileSync(path.join(FIXTURE_DIR, name), 'utf8');
}

/** 逐字节比较：先比 Buffer，再比字符串，确保差异信息可读。 */
function expectByteEqual(actual: string, expected: string, label: string): void {
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (!a.equals(b)) {
    const at = a.findIndex((byte, index) => byte !== b[index]);
    throw new Error(
      `${label}：第 ${at} 字节起不一致（长度 ${a.length} vs ${b.length}）\n` +
        `期望：${JSON.stringify(expected.slice(Math.max(0, at - 20), at + 20))}\n` +
        `实际：${JSON.stringify(actual.slice(Math.max(0, at - 20), at + 20))}`,
    );
  }
}

describe('往返 fixture 完整性', () => {
  it('至少 50 个样例（手册 04 要求）', () => {
    expect(names.length).toBeGreaterThanOrEqual(50);
  });

  it('覆盖 ADR 0006 列出的全部漂移类型', () => {
    const required = [
      '02-heading-setext.md', // setext 标题
      '06-list-unordered-star.md', // * 列表
      '16-code-fenced-tilde.md', // ~~~ 围栏
      '21-table-align-colon.md', // 表格对齐冒号
      '27-inline-emphasis-underscore.md', // _ 斜体
      '33-frontmatter-basic.md', // frontmatter
      '37-wikilink.md', // 双链
      '40-callout-note.md', // 提示块
      '51-crlf-line-endings.md', // CRLF
      '04-paragraph-no-trailing-newline.md', // 结尾换行
    ];
    for (const name of required) {
      expect(names, `缺少 fixture：${name}`).toContain(name);
    }
  });
});

describe('打开 → 不编辑 → 保存逐字节不变', () => {
  for (const name of names) {
    it(name, () => {
      const original = read(name);
      const doc = parseMarkdown(original);
      expectByteEqual(serializeDocument(doc), original, name);
    });
  }
});

describe('解析结构合理', () => {
  it('frontmatter 被单独识别为一个块', () => {
    const doc = parseMarkdown(read('33-frontmatter-basic.md'));
    expect(doc.blocks[0]?.type).toBe('frontmatter');
    expect(doc.blocks.length).toBeGreaterThan(1);
  });

  it('CRLF 文档的块切片自带 CRLF', () => {
    const doc = parseMarkdown(read('51-crlf-line-endings.md'));
    expect(doc.eol).toBe('\r\n');
    expect(doc.blocks.some((block) => block.raw.includes('\r\n'))).toBe(true);
  });

  it('BOM 文档保留 bom 标记', () => {
    const doc = parseMarkdown(read('52-bom-prefix.md'));
    expect(doc.bom).toBe(true);
  });

  it('空文件解析出 0 个块', () => {
    expect(parseMarkdown(read('45-empty-file.md')).blocks.length).toBe(0);
  });

  it('每个块的 raw 都等于原文对应切片', () => {
    for (const name of names) {
      const md = read(name);
      const doc = parseMarkdown(md);
      for (const block of doc.blocks) {
        expect(md.slice(block.start, block.end), `${name} 块 ${block.index}`).toBe(block.raw);
      }
    }
  });
});

describe('只编辑一块时 diff 只包含这一块', () => {
  /** 用「逐行找最长公共前后缀」的方式，确认改动只落在一处。 */
  function changedLineRange(before: string, after: string): { start: number; end: number } {
    const a = before.split('\n');
    const b = after.split('\n');
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    return { start: prefix, end: a.length - suffix };
  }

  it('替换中间的列表块，前后块原样不动', () => {
    const md = ['# 标题', '', '第一段。', '', '- 甲', '- 乙', '', '结尾段。', ''].join('\n');
    const doc = parseMarkdown(md);
    const target = doc.blocks.findIndex((block) => block.type === 'list');
    expect(target).toBeGreaterThan(-1);

    const next = serializeDocument(doc, {
      edits: [{ index: target, markdown: '- 甲\n- 丙\n- 乙' }],
    });

    const range = changedLineRange(md, next);
    // 原两行列表变成三行，等价于在 `- 乙`（第 5 行）前插入 `- 丙`：
    // 公共前缀到第 4 行 `- 甲` 为止，故 start = end = 5。
    expect(range.start).toBe(5);
    expect(range.end).toBe(5);
    // 第一个块与最后一个块必须逐字节相同。
    expect(next.startsWith('# 标题\n\n第一段。\n\n')).toBe(true);
    expect(next.endsWith('\n结尾段。\n')).toBe(true);
  });

  it('改标题块不影响表格块的原文对齐', () => {
    const md = ['# 旧标题', '', '| 左 | 右 |', '|:---|---:|', '| 1 | 2 |', ''].join('\n');
    const doc = parseMarkdown(md);
    const next = serializeDocument(doc, { edits: [{ index: 0, markdown: '# 新标题' }] });

    expect(next).toBe(['# 新标题', '', '| 左 | 右 |', '|:---|---:|', '| 1 | 2 |', ''].join('\n'));
    // 表格的冒号对齐没有被 serializer 碰过。
    expect(next).toContain('|:---|---:|');
  });

  it('编辑 frontmatter 以外的块时 frontmatter 原样保留', () => {
    const md = read('34-frontmatter-nested.md');
    const doc = parseMarkdown(md);
    const next = serializeDocument(doc, { edits: [{ index: 1, markdown: '# 换了标题' }] });

    expect(next.startsWith('---\ntitle: x\nmeta:\n  author: 张三\n  date: 2026-01-01\n---\n')).toBe(
      true,
    );
    expect(next).toContain('# 换了标题');
  });

  it('对每个 fixture 都保证「空 edits 时零差异」', () => {
    for (const name of names) {
      const md = read(name);
      const doc = parseMarkdown(md);
      expect(changedLineRange(md, serializeDocument(doc, { edits: [] }))).toEqual({
        start: md.split('\n').length,
        end: md.split('\n').length,
      });
    }
  });
});

describe('新建内容走 serializer', () => {
  it('规范化列表与标题，且不带结尾换行', () => {
    expect(stringifyMarkdown('*   a\n*   b')).toBe('- a\n- b');
  });

  it('追加内容时保持原文不改，只在末尾加新块', () => {
    const md = '# 标题\n';
    const doc = parseMarkdown(md);
    const next = serializeDocument(doc, { appended: ['新段落'] });
    expect(next.startsWith('# 标题\n')).toBe(true);
    expect(next).toContain('新段落');
  });
});
