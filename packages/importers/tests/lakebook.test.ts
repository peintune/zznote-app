/**
 * 语雀 `.lakebook` 导入的核心测试（IMP-06）。
 *
 * fixture 按语雀官方开发者文档（lakebook 格式说明 + lake asl 格式说明）
 * 手写：tar 包 + 双层 $meta.json + tocYml + ${slug}.json。
 */

import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

import {
  LakebookError,
  assembleLakebook,
  parseLakeDoc,
  parseMetaJson,
  parseTocYml,
  readLakebookArchive,
  untar,
  yuqueImporter,
} from '../src/index';
import { cleanup, makeContext, makeSourceDir, memoryTarget } from './helpers';

/** 打一个 ustar tar 包（测试 fixture 用）。目录条目用 `type: 'dir'`。 */
type FixtureEntry = { path: string; content?: string; type?: 'dir' };
function makeTar(entries: FixtureEntry[]): Uint8Array {
  const blocks: Buffer[] = [];
  const writeHeader = (path: string, size: number, type: 'file' | 'dir'): void => {
    const header = Buffer.alloc(512, 0);
    header.write(path.slice(0, 99), 0, 'utf8');
    header.write(size.toString(8).padStart(11, '0') + '\u0000', 124, 'ascii');
    header.write('000000\u0000', 148, 'ascii'); // checksum 占位
    header.write(type === 'dir' ? '5' : '0', 156, 'ascii');
    header.write('ustar\u0000', 257, 'ascii');
    header.write('00', 263, 'ascii');
    // checksum：所有字节之和（checksum 字段按空格算）。
    let sum = 0;
    for (let i = 0; i < 512; i += 1) {
      const inChecksumField = i >= 148 && i < 156;
      sum += inChecksumField ? 0x20 : header[i]!;
    }
    header.write(sum.toString(8).padStart(6, '0') + '\u0000 ', 148, 'ascii');
    blocks.push(header);
  };

  for (const entry of entries) {
    if (entry.type === 'dir') {
      writeHeader(entry.path.endsWith('/') ? entry.path : `${entry.path}/`, 0, 'dir');
      continue;
    }
    const data = Buffer.from(entry.content ?? '', 'utf8');
    writeHeader(entry.path, data.length, 'file');
    blocks.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
  }
  blocks.push(Buffer.alloc(1024, 0)); // 结束标记
  return new Uint8Array(Buffer.concat(blocks));
}

/** 双层 $meta.json 的内容。 */
function metaJson(name: string, tocYml: string): string {
  return JSON.stringify({ meta: JSON.stringify({ book: { name, tocYml } }) });
}

const TOC = `\
- title: 第一章
  type: TITLE
  url: ""
  level: 0
  uuid: u-title-1
- title: 缓存设计
  type: DOC
  url: abc123
  level: 1
  uuid: u-doc-1
  parent_uuid: u-title-1
- title: 第二篇
  type: DOC
  url: def456
  level: 1
  uuid: u-doc-2
  parent_uuid: u-title-1
`;

const DOC_HTML = '<h2>要点</h2><ol><li>命中率</li><li>淘汰策略</li></ol>';

function docJson(title: string, bodyHtml: string): string {
  return JSON.stringify({ title, body_html: bodyHtml, body_asl: '', word_count: 100 });
}

/** 标准 fixture：一个知识库、两个文档。 */
function makeLakebookBytes(): Uint8Array {
  return makeTar([
    { path: 'mybook/', type: 'dir' },
    { path: 'mybook/$meta.json', content: metaJson('我的知识库', TOC) },
    { path: 'mybook/abc123.json', content: docJson('缓存设计', DOC_HTML) },
    { path: 'mybook/def456.json', content: docJson('第二篇', '<p>正文。</p>') },
  ]);
}

describe('tar 解包', () => {
  it('读出全部文件条目，目录条目跳过', () => {
    const entries = untar(makeLakebookBytes());
    const paths = entries.map((entry) => entry.path);
    expect(paths).toContain('mybook/$meta.json');
    expect(paths).toContain('mybook/abc123.json');
    // 目录条目（'mybook/'）不产出。
    expect(paths).not.toContain('mybook/');
    expect(entries).toHaveLength(3);
  });

  it('条目内容正确', () => {
    const entries = untar(makeLakebookBytes());
    const meta = entries.find((entry) => entry.path === 'mybook/abc123.json')!;
    expect(Buffer.from(meta.data).toString('utf8')).toContain('缓存设计');
  });

  it('条目数超限时报炸弹', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ path: `f${i}`, content: 'x' }));
    expect(() => untar(makeTar(many), { maxEntries: 3, maxBytes: 1024 })).toThrow(LakebookError);
  });
});

describe('$meta.json 与 tocYml', () => {
  it('双层 JSON 解析出书名与目录', () => {
    const { name, toc } = parseMetaJson(metaJson('我的知识库', TOC));
    expect(name).toBe('我的知识库');
    expect(toc).toHaveLength(3);
    expect(toc[0]).toMatchObject({ type: 'TITLE', title: '第一章', level: 0 });
    expect(toc[1]).toMatchObject({ type: 'DOC', url: 'abc123', parentUuid: 'u-title-1' });
  });

  it('meta 不是字符串时报错', () => {
    expect(() => parseMetaJson('{"meta": 1}')).toThrow(LakebookError);
  });

  it('tocYml 的引号值剥引号', () => {
    const toc = parseTocYml('- title: "带引号"\n  type: TITLE\n  url: ""\n  level: 0');
    expect(toc[0]!.title).toBe('带引号');
  });
});

describe('文档解析', () => {
  it('body_html 优先于 body', () => {
    const doc = parseLakeDoc(
      JSON.stringify({ title: 'T', body: 'fallback', body_html: '<p>html</p>' }),
      'slug',
    );
    expect(doc.bodyHtml).toBe('<p>html</p>');
  });

  it('asl 里含表格卡片时标记 isTable', () => {
    const doc = parseLakeDoc(
      JSON.stringify({ title: 'T', body_html: '', body_asl: '[{"type":"ne-table"}]' }),
      'slug',
    );
    expect(doc.isTable).toBe(true);
  });
});

describe('lakebook 组装', () => {
  it('剥掉 tar 的包装目录前缀', () => {
    const book = assembleLakebook(untar(makeLakebookBytes()));
    expect(book.name).toBe('我的知识库');
    expect(book.docs.size).toBe(2);
    expect(book.docs.get('abc123')!.title).toBe('缓存设计');
  });

  it('gzip 的 lakebook 也能读', () => {
    const gz = gzipSync(Buffer.from(makeLakebookBytes()));
    const entries = readLakebookArchive(new Uint8Array(gz));
    expect(entries.length).toBe(3);
  });

  it('目录里有 DOC 但文档缺失时告警', () => {
    const bytes = makeTar([
      { path: 'b/', type: 'dir' },
      { path: 'b/$meta.json', content: metaJson('B', TOC) },
      { path: 'b/abc123.json', content: docJson('缓存设计', DOC_HTML) },
      // def456 缺失。
    ]);
    const book = assembleLakebook(untar(bytes));
    expect(book.warnings.some((w) => w.includes('第二篇'))).toBe(true);
  });
});

describe('语雀导入器', () => {
  it('scan 按目录树产出路径，TITLE 成目录', async () => {
    const source = makeSourceDir({ 'book.lakebook': makeLakebookBytes() });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await yuqueImporter.scan(ctx);

    const notes = plan.items.filter((item) => item.kind === 'note');
    expect(notes).toHaveLength(2);
    const paths = notes.map((item) => item.targetPath);
    expect(paths).toContain('第一章/缓存设计.md');
    expect(paths).toContain('第一章/第二篇.md');
  });

  it('run 转出 Markdown（标题 + 列表）', async () => {
    const source = makeSourceDir({ 'book.lakebook': makeLakebookBytes() });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await yuqueImporter.scan(ctx);

    let ok = 0;
    for await (const event of yuqueImporter.run(plan, ctx)) {
      if (event.type === 'item' && event.status === 'ok') ok += 1;
    }
    expect(ok).toBe(2);

    const noteTarget = plan.items.find((item) => item.targetPath.includes('缓存设计'))!.targetPath;
    const markdown = target.texts.get(noteTarget) ?? '';
    expect(markdown).toContain('# 缓存设计');
    // 有序列表转出来。
    expect(markdown).toMatch(/1\.|[-*] 命中率|命中率/);
  });

  it('目录形态的源（含一个 lakebook）也能定位', async () => {
    const source = makeSourceDir({ '导出/知识库.lakebook': makeLakebookBytes() });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await yuqueImporter.scan(ctx);
    expect(plan.items.filter((item) => item.kind === 'note')).toHaveLength(2);
  });

  it('表格文档给提示而不是空文件', async () => {
    const bytes = makeTar([
      { path: 'b/', type: 'dir' },
      {
        path: 'b/$meta.json',
        content: metaJson('B', '- title: 表\n  type: DOC\n  url: tbl\n  level: 0\n'),
      },
      {
        path: 'b/tbl.json',
        content: JSON.stringify({
          title: '表',
          body_html: '',
          body_asl: 'ne-table',
          word_count: 1,
        }),
      },
    ]);
    const source = makeSourceDir({ 'book.lakebook': bytes });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await yuqueImporter.scan(ctx);

    let written = 0;
    for await (const event of yuqueImporter.run(plan, ctx)) {
      if (event.type === 'item' && event.status === 'ok') written += 1;
    }
    expect(written).toBe(1);
    const markdown = target.texts.get(plan.items[0]!.targetPath) ?? '';
    expect(markdown).toContain('表格/数据表');
  });
});

afterEach(cleanup);
