/**
 * CSV 解析（PV-01）。
 *
 * RFC 4180 的边界：引号包裹、`""` 转义、字段内换行、CRLF、行尾缺列。
 */

import { describe, expect, it } from 'vitest';

import { delimiterFor, parseCsv, parseDelimited, takeRows } from '../src/renderer/lib/csv';
import {
  exceedsLimit,
  extensionOf,
  formatSize,
  isEditable,
  resolveViewer,
} from '../src/renderer/lib/viewers';

describe('parseDelimited', () => {
  it('基础切分', () => {
    expect(parseDelimited('a,b\n1,2\n', ',')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('引号里的逗号不拆列', () => {
    expect(parseDelimited('"含,逗号",x\n', ',')).toEqual([['含,逗号', 'x']]);
  });

  it('`""` 转义成一个引号', () => {
    expect(parseDelimited('"a""b",c\n', ',')).toEqual([['a"b', 'c']]);
  });

  it('引号内换行保留在字段里', () => {
    expect(parseDelimited('"第一行\n第二行",x\n', ',')).toEqual([['第一行\n第二行', 'x']]);
  });

  it('CRLF 行尾', () => {
    expect(parseDelimited('a,b\r\n1,2\r\n', ',')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('最后一行没有换行也能收', () => {
    expect(parseDelimited('a,b\n1,2', ',')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('TSV 用制表符', () => {
    expect(parseDelimited('a\tb\n1\t2\n', '\t')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('空文本返回空数组', () => {
    expect(parseDelimited('', ',')).toEqual([]);
  });

  it('行尾缺列时保留短行（不补空）', () => {
    expect(parseDelimited('a,b\n1\n', ',')).toEqual([['a', 'b'], ['1']]);
  });
});

describe('parseCsv', () => {
  it('拆出表头与数据行', () => {
    const table = parseCsv('名称,数量\n苹果,3\n梨,5\n', ',');
    expect(table.header).toEqual(['名称', '数量']);
    expect(table.rows).toEqual([
      ['苹果', '3'],
      ['梨', '5'],
    ]);
    expect(table.columns).toBe(2);
  });

  it('列数取最宽的一行', () => {
    expect(parseCsv('a,b\n1,2,3\n', ',').columns).toBe(3);
  });

  it('空文本', () => {
    expect(parseCsv('', ',')).toEqual({ header: [], rows: [], columns: 0 });
  });
});

describe('delimiterFor', () => {
  it('tsv 用制表符，其余用逗号', () => {
    expect(delimiterFor('a.tsv')).toBe('\t');
    expect(delimiterFor('a.TSV')).toBe('\t');
    expect(delimiterFor('a.csv')).toBe(',');
  });
});

describe('takeRows', () => {
  it('未超限时不截断', () => {
    const table = parseCsv('h\n1\n2\n', ',');
    expect(takeRows(table, 10)).toEqual({ rows: [['1'], ['2']], truncated: false });
  });

  it('超限时截断并标记', () => {
    const table = parseCsv('h\n1\n2\n3\n', ',');
    const result = takeRows(table, 2);
    expect(result.rows.length).toBe(2);
    expect(result.truncated).toBe(true);
  });
});

describe('viewers 分派', () => {
  it('扩展名识别', () => {
    expect(extensionOf('a.MD')).toBe('.md');
    expect(extensionOf('dir/a.tar.gz')).toBe('.gz');
    expect(extensionOf('无扩展名')).toBe('');
    expect(extensionOf('.gitignore')).toBe('');
  });

  it('Markdown 走编辑器且可编辑', () => {
    expect(resolveViewer('a.md').kind).toBe('markdown');
    expect(isEditable('a.md')).toBe(true);
  });

  it('代码与文本可编辑', () => {
    for (const path of ['a.js', 'a.py', 'a.json', 'a.yaml', 'a.txt', 'a.log']) {
      expect(isEditable(path), path).toBe(true);
    }
  });

  it('图片与音视频不可编辑', () => {
    for (const path of ['a.png', 'a.svg', 'a.mp3', 'a.mp4']) {
      expect(isEditable(path), path).toBe(false);
    }
  });

  it('未识别类型走兜底', () => {
    const viewer = resolveViewer('a.xyz');
    expect(viewer.kind).toBe('fallback');
    expect(viewer.canEdit).toBe(false);
  });

  it('无扩展名的文件走兜底', () => {
    expect(resolveViewer('Makefile').kind).toBe('fallback');
  });

  it('大小上限只对文本类生效', () => {
    // 文本类有 50MB 上限
    expect(exceedsLimit('a.txt', 51 * 1024 * 1024)).toBe(true);
    expect(exceedsLimit('a.txt', 1024)).toBe(false);
    // 图片没有上限
    expect(exceedsLimit('a.png', 999 * 1024 * 1024)).toBe(false);
  });
});

describe('formatSize', () => {
  it('按单位换算', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(1024)).toBe('1.0 KB');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(1024 * 1024)).toBe('1.0 MB');
  });

  it('异常值给占位符', () => {
    expect(formatSize(-1)).toBe('—');
    expect(formatSize(Number.NaN)).toBe('—');
  });
});
