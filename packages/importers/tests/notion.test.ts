/**
 * Notion 导入的核心测试（IMP-04）。
 *
 * fixture 按 Notion「Markdown & CSV」导出的实际行为手写：
 * UUID 后缀、URL 编码的链接、CSV 数据库。
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  csvToTable,
  notionImporter,
  parseCsvLine,
  rewriteNotionLinks,
  stripUuid,
  stripUuidPath,
} from '../src/index';
import { cleanup, makeContext, makeSourceDir, memoryTarget } from './helpers';

const UUID = '2f8c1a3eb5d94c6fa1e2c3d4e5f60789';

describe('Notion 文件名清理', () => {
  it('去掉 32 位 UUID 后缀，保留扩展名', () => {
    expect(stripUuid(`我的笔记 ${UUID}.md`)).toBe('我的笔记.md');
    expect(stripUuid(`目录 ${UUID}`)).toBe('目录');
  });

  it('普通文件名不动', () => {
    expect(stripUuid('我的笔记.md')).toBe('我的笔记.md');
    // 32 位 hex 但前面没有空格——可能是用户自己的命名，不删。
    expect(stripUuid('abcdef0123456789abcdef0123456789.md')).toBe(
      'abcdef0123456789abcdef0123456789.md',
    );
  });

  it('整条路径逐段清理', () => {
    expect(stripUuidPath(`项目 ${UUID}/子页面 ${UUID}.md`)).toBe('项目/子页面.md');
  });
});

describe('CSV 解析', () => {
  it('标准 CSV 行', () => {
    expect(parseCsvLine('a,b,c')).toEqual(['a', 'b', 'c']);
    expect(parseCsvLine('a,"b,with comma",c')).toEqual(['a', 'b,with comma', 'c']);
    expect(parseCsvLine('"有""引号""",x')).toEqual(['有"引号"', 'x']);
    expect(parseCsvLine('')).toEqual(['']);
  });

  it('CSV 全文转 Markdown 表格', () => {
    const table = csvToTable('名称,状态\n任务一,进行中\n任务二,已完成');
    expect(table.split('\n')[0]).toBe('| 名称 | 状态 |');
    expect(table).toContain('| 任务一 | 进行中 |');
    expect(table.split('\n')[1]).toBe('| --- | --- |');
  });

  it('单元格里的竖线被转义', () => {
    const table = csvToTable('名称\na|b');
    expect(table).toContain('a\\|b');
  });
});

describe('Notion 链接重写', () => {
  it('内部链接按重命名表映射', () => {
    const renames = new Map([['子页面 ' + UUID + '.md', '子页面.md']]);
    const markdown = `[子页面](%E5%AD%90%E9%A1%B5%E9%9D%A2%20${UUID}.md)`;
    expect(rewriteNotionLinks(markdown, renames)).toBe('[子页面](子页面.md)');
  });

  it('外部链接不动', () => {
    const renames = new Map();
    const markdown = '[官网](https://example.com)';
    expect(rewriteNotionLinks(markdown, renames)).toBe(markdown);
  });

  it('锚点链接保留', () => {
    const renames = new Map();
    expect(rewriteNotionLinks('[本页](#标题)', renames)).toBe('[本页](#标题)');
  });
});

describe('Notion 导入器', () => {
  it('scan 去掉 UUID、CSV 同时产出笔记与附件', async () => {
    const source = makeSourceDir({
      [`Export-1234abcd/项目 ${UUID}/我的笔记 ${UUID}.md`]: '# 项目\n\n正文。',
      [`Export-1234abcd/项目 ${UUID}/Tasks ${UUID}.csv`]: '名称,状态\n任务一,进行中',
      [`Export-1234abcd/项目 ${UUID}/图片 ${UUID}.png`]: new Uint8Array([1, 2, 3]),
    });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await notionImporter.scan(ctx);

    const notes = plan.items.filter((item) => item.kind === 'note');
    const attachments = plan.items.filter((item) => item.kind === 'attachment');
    // md 1 篇 + csv 转的 1 篇；附件 = png + 原始 csv。
    expect(notes).toHaveLength(2);
    expect(attachments).toHaveLength(2);

    // 路径全部去掉了 UUID。
    for (const item of plan.items) {
      expect(item.targetPath).not.toMatch(/[0-9a-f]{32}/);
    }
    // CSV 转出的笔记目标名是 .md。
    expect(notes.some((note) => note.targetPath.endsWith('Tasks.md'))).toBe(true);
    // CSV 原文件作为附件保留。
    expect(attachments.some((item) => item.targetPath.endsWith('.csv'))).toBe(true);
  });

  it('run 把 CSV 转成 Markdown 表格笔记', async () => {
    const source = makeSourceDir({
      [`Tasks ${UUID}.csv`]: '名称,状态\n任务一,进行中\n任务二,已完成',
    });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await notionImporter.scan(ctx);

    const events = [];
    for await (const event of notionImporter.run(plan, ctx)) events.push(event);
    const done = events.at(-1);
    expect(done?.type).toBe('done');

    const csvNote = plan.items.find((item) => item.kind === 'note')!;
    const markdown = target.texts.get(csvNote.targetPath) ?? '';
    expect(markdown).toContain('# Tasks');
    expect(markdown).toContain('| 任务一 | 进行中 |');
  });

  it('run 重写 Markdown 里的内部链接', async () => {
    const source = makeSourceDir({
      [`父页面 ${UUID}.md`]: `[子页面](%E5%AD%90%E9%A1%B5%E9%9D%A2%20${UUID}.md)`,
      [`子页面 ${UUID}.md`]: '# 子页面\n\n内容。',
    });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await notionImporter.scan(ctx);

    let items = 0;
    for await (const event of notionImporter.run(plan, ctx)) {
      if (event.type === 'item') items += 1;
    }
    expect(items).toBeGreaterThan(0);
    const parent = plan.items.find((item) => item.targetPath.includes('父页面'))!;
    const markdown = target.texts.get(parent.targetPath) ?? '';
    // 链接已指向清理后的文件名。
    expect(markdown).toContain('[子页面](子页面.md)');
  });
});

afterEach(cleanup);
