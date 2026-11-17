/**
 * 导出（EXP-01）。
 *
 * 三块：zip 打包（结构可被解析回）、HTML 渲染（标签与转义）、链接改写（不动代码）。
 */

import { describe, expect, it } from 'vitest';

import { convertWikiLinks, exportNotes, guessMime, splitByCode, toBase64 } from '../src/engine';
import { escapeHtml, splitWidth, stripWikiLink } from '../src/html';
import { buildZip, crc32, normalizePath, toDosDateTime } from '../src/zip';

const NOW = new Date(2026, 10, 15, 10, 30, 0);

describe('crc32', () => {
  it('空数据为 0', () => {
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('与已知向量一致', () => {
    // "123456789" 的 CRC32 是 0xCBF43926（标准测试向量）。
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('buildZip', () => {
  /** 从 zip 字节流里按中央目录读出条目（用于验证结构）。 */
  function readZip(data: Uint8Array): { path: string; size: number; offset: number }[] {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

    // 找中央目录结束记录（从尾部倒着找签名）。
    let endOffset = -1;
    for (let index = data.length - 22; index >= 0; index -= 1) {
      if (view.getUint32(index, true) === 0x06054b50) {
        endOffset = index;
        break;
      }
    }
    expect(endOffset, '应能找到中央目录结束记录').toBeGreaterThanOrEqual(0);

    const count = view.getUint16(endOffset + 10, true);
    let cursor = view.getUint32(endOffset + 16, true);
    const entries: { path: string; size: number; offset: number }[] = [];

    for (let index = 0; index < count; index += 1) {
      expect(view.getUint32(cursor, true)).toBe(0x02014b50);
      const size = view.getUint32(cursor + 24, true);
      const nameLength = view.getUint16(cursor + 28, true);
      const extraLength = view.getUint16(cursor + 30, true);
      const commentLength = view.getUint16(cursor + 32, true);
      const localOffset = view.getUint32(cursor + 42, true);
      const nameBytes = data.subarray(cursor + 46, cursor + 46 + nameLength);
      entries.push({
        path: new TextDecoder().decode(nameBytes),
        size,
        offset: localOffset,
      });
      cursor += 46 + nameLength + extraLength + commentLength;
    }

    return entries;
  }

  it('单个条目的路径、大小与内容正确', () => {
    const content = new TextEncoder().encode('# 你好\n');
    const zip = buildZip([{ path: 'a.md', data: content, mtime: NOW }]);

    const entries = readZip(zip);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.path).toBe('a.md');
    expect(entries[0]?.size).toBe(content.length);

    // 本地头之后紧跟原始数据。
    const offset = (entries[0]?.offset ?? 0) + 30 + 'a.md'.length;
    expect(new TextDecoder().decode(zip.subarray(offset, offset + content.length))).toBe(
      '# 你好\n',
    );
  });

  it('多个条目与子目录路径', () => {
    const zip = buildZip([
      { path: 'a.md', data: new TextEncoder().encode('a'), mtime: NOW },
      { path: '附件/p.png', data: new Uint8Array([1, 2, 3]), mtime: NOW },
    ]);
    const entries = readZip(zip);
    expect(entries.map((entry) => entry.path)).toEqual(['a.md', '附件/p.png']);
    expect(entries[1]?.size).toBe(3);
  });

  it('空列表也能生成合法的空 zip', () => {
    const zip = buildZip([]);
    expect(readZip(zip)).toHaveLength(0);
    // 只有 22 字节的结束记录。
    expect(zip.length).toBe(22);
  });

  it('文件名用 UTF-8 标志位（0x0800）', () => {
    const zip = buildZip([{ path: '中文.md', data: new Uint8Array([1]), mtime: NOW }]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // 本地头第 6 字节是通用标志。
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);
  });
});

describe('toDosDateTime', () => {
  it('编码年份与日期', () => {
    const { date, time } = toDosDateTime(new Date(2026, 10, 15, 10, 30, 20));
    expect((date >> 9) + 1980).toBe(2026);
    expect((date >> 5) & 0x0f).toBe(11); // 月份从 1 开始
    expect(date & 0x1f).toBe(15);
    expect((time >> 11) & 0x1f).toBe(10);
    expect((time >> 5) & 0x3f).toBe(30);
    expect((time & 0x1f) * 2).toBe(20);
  });

  it('1980 年之前的日期被夹到 1980', () => {
    const { date } = toDosDateTime(new Date(1970, 0, 1));
    expect((date >> 9) + 1980).toBe(1980);
  });
});

describe('normalizePath', () => {
  it('反斜杠转正斜杠并去掉前导斜杠', () => {
    expect(normalizePath('a\\b\\c.md')).toBe('a/b/c.md');
    expect(normalizePath('/a.md')).toBe('a.md');
  });
});

describe('escapeHtml', () => {
  it('转义 & < > "', () => {
    // 单引号不转义：`escapeHtml` 用于文本节点与双引号属性值，两者都不需要它。
    expect(escapeHtml('<a href="x">&')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;');
    expect(escapeHtml("it's")).toBe("it's");
  });
});

describe('splitWidth / stripWikiLink', () => {
  it('拆宽度', () => {
    expect(splitWidth('a.png|240')).toEqual(['a.png', '240']);
    expect(splitWidth('a.png')).toEqual(['a.png', null]);
    expect(splitWidth('a.png|abc')).toEqual(['a.png|abc', null]);
  });

  it('双链转纯文本', () => {
    expect(stripWikiLink('见 [[目标]]')).toBe('见 目标');
    expect(stripWikiLink('见 [[目标|别名]]')).toBe('见 别名');
  });
});

describe('convertWikiLinks', () => {
  it('裸双链转标准链接', () => {
    const result = convertWikiLinks('见 [[目标]]', true);
    expect(result.content).toBe('见 [目标](%E7%9B%AE%E6%A0%87.md)');
    expect(result.count).toBe(1);
  });

  it('保留别名', () => {
    const result = convertWikiLinks('见 [[目标|别名]]', true);
    expect(result.content).toBe('见 [别名](%E7%9B%AE%E6%A0%87.md)');
  });

  it('不保留别名时用目标名', () => {
    expect(convertWikiLinks('[[目标|别名]]', false).content).toBe('[目标](%E7%9B%AE%E6%A0%87.md)');
  });

  it('带锚点', () => {
    // `encodeURI` 不编码 `#`——它本来就是 URL 的片段分隔符，保留才能正确跳转。
    expect(convertWikiLinks('[[目标#小节]]', true).content).toBe(
      '[目标#小节](%E7%9B%AE%E6%A0%87#%E5%B0%8F%E8%8A%82.md)',
    );
  });

  it('嵌入（![[x]]）保持原样', () => {
    const result = convertWikiLinks('![[图片.png]]', true);
    expect(result.content).toBe('![[图片.png]]');
    expect(result.count).toBe(0);
  });

  it('代码块与行内代码里的双链不动', () => {
    const result = convertWikiLinks('[[真]]\n\n```\n[[假]]\n```\n\n`[[也假]]`\n', true);
    expect(result.content).toContain('[真](');
    expect(result.content).toContain('[[假]]');
    expect(result.content).toContain('`[[也假]]`');
    expect(result.count).toBe(1);
  });

  it('多处引用都计数', () => {
    expect(convertWikiLinks('[[a]] [[b]] [[c]]', true).count).toBe(3);
  });

  it('没有双链时原样返回', () => {
    expect(convertWikiLinks('普通文本', true)).toEqual({ content: '普通文本', count: 0 });
  });
});

describe('splitByCode', () => {
  it('切出围栏与行内代码段', () => {
    const parts = splitByCode('前 `行内` 中 ```\n块\n``` 后');
    expect(parts.filter((part) => part.isCode)).toHaveLength(2);
    expect(parts.filter((part) => !part.isCode).map((part) => part.text)).toEqual([
      '前 ',
      ' 中 ',
      ' 后',
    ]);
  });

  it('没有代码时整段返回', () => {
    expect(splitByCode('纯文本')).toEqual([{ text: '纯文本', isCode: false }]);
  });
});

describe('exportNotes', () => {
  it('Markdown zip：笔记与附件都在包里', () => {
    const result = exportNotes({
      format: 'markdown-zip',
      notes: [{ path: '笔记/a.md', content: '# A\n' }],
      attachments: [{ path: '笔记/p.png', data: new Uint8Array([1, 2]) }],
      now: NOW,
    });

    expect(result.mime).toBe('application/zip');
    expect(result.stats.notes).toBe(1);
    expect(result.stats.attachments).toBe(1);
    // zip 以 PK 开头。
    expect(result.data[0]).toBe(0x50);
    expect(result.data[1]).toBe(0x4b);
  });

  it('Markdown zip：默认把双链转成标准链接', () => {
    const result = exportNotes({
      format: 'markdown-zip',
      notes: [{ path: 'a.md', content: '见 [[目标]]\n' }],
      now: NOW,
    });
    expect(result.stats.rewrittenLinks).toBe(1);
    // 在 zip 里找到改写后的文本。
    const text = new TextDecoder().decode(result.data);
    expect(text).toContain('[目标]');
  });

  it('Markdown zip：不传附件但引用了图片时给警告', () => {
    const result = exportNotes({
      format: 'markdown-zip',
      notes: [{ path: 'a.md', content: '![图](p.png)\n' }],
      now: NOW,
    });
    expect(result.warnings.some((w) => w.includes('图片'))).toBe(true);
  });

  it('单篇导出用笔记名做文件名', () => {
    const result = exportNotes({
      format: 'markdown-zip',
      notes: [{ path: 'dir/我的笔记.md', content: 'x' }],
      now: NOW,
    });
    expect(result.fileName).toBe('我的笔记.md.zip');
  });

  it('多篇导出用日期命名', () => {
    const result = exportNotes({
      format: 'markdown-zip',
      notes: [
        { path: 'a.md', content: 'a' },
        { path: 'b.md', content: 'b' },
      ],
      now: NOW,
    });
    expect(result.fileName).toBe('笔记导出-20261115.zip');
  });

  it('HTML：单篇输出完整文档', () => {
    const result = exportNotes({
      format: 'html',
      notes: [{ path: 'a.md', content: '# 标题\n\n正文\n' }],
      now: NOW,
    });
    const html = new TextDecoder().decode(result.data);
    expect(result.mime).toBe('text/html');
    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('正文');
    expect(html).toContain('<style>');
  });

  it('HTML：图片内联为 base64', () => {
    const result = exportNotes({
      format: 'html',
      notes: [{ path: 'a.md', content: '![图](p.png)\n' }],
      attachments: [{ path: 'p.png', data: new Uint8Array([137, 80, 78, 71]) }],
      now: NOW,
    });
    const html = new TextDecoder().decode(result.data);
    expect(html).toContain('data:image/png;base64,');
    expect(result.stats.inlinedImages).toBe(1);
  });

  it('HTML：多篇拼在一起', () => {
    const result = exportNotes({
      format: 'html',
      notes: [
        { path: 'a.md', content: 'A 内容' },
        { path: 'b.md', content: 'B 内容' },
      ],
      now: NOW,
    });
    const html = new TextDecoder().decode(result.data);
    expect(html).toContain('A 内容');
    expect(html).toContain('B 内容');
    expect(html).toContain('<h1>b</h1>');
  });

  it('没有笔记时抛错', () => {
    expect(() => exportNotes({ format: 'markdown-zip', notes: [], now: NOW })).toThrow(
      /没有可导出/,
    );
  });
});

describe('guessMime', () => {
  it('常见图片类型', () => {
    expect(guessMime('a.png')).toBe('image/png');
    expect(guessMime('a.JPG')).toBe('image/jpeg');
    expect(guessMime('a.svg')).toBe('image/svg+xml');
    expect(guessMime('a.unknown')).toBe('application/octet-stream');
  });
});

describe('toBase64', () => {
  it('编码正确', () => {
    expect(toBase64(new Uint8Array([137, 80, 78, 71]))).toBe('iVBORw==');
  });

  it('空数组', () => {
    expect(toBase64(new Uint8Array())).toBe('');
  });
});
