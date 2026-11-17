/**
 * 导入执行的流程语义（IMP-01）。
 *
 * 冲突策略、逐项进度、单项失败隔离、取消、报告统计——这些是「框架该保证的事」，
 * 与具体导入器的格式转换无关（那是 IMP-02）。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { applyConflictPolicy } from '../src/engine';
import { markdownImporter } from '../src/markdown-importer';
import type { ImportEvent } from '../src/types';
import { cleanup, makeContext, makeSourceDir, memoryTarget } from './helpers';

afterEach(cleanup);

describe('executeImport', () => {
  async function collect(stream: AsyncIterable<ImportEvent>): Promise<ImportEvent[]> {
    const events: ImportEvent[] = [];
    for await (const event of stream) events.push(event);
    return events;
  }

  it('写笔记与附件，产出 start/item/done', async () => {
    const root = makeSourceDir({ 'a.md': '# A\n', 'pic.png': 'x' });
    const target = memoryTarget();
    const ctx = makeContext(root, target);
    const plan = await markdownImporter.scan(ctx);

    const events = await collect(markdownImporter.run(plan, ctx));
    expect(events[0]).toEqual({ type: 'start', total: 2 });
    expect(events.filter((e) => e.type === 'item')).toHaveLength(2);
    expect(events.at(-1)?.type).toBe('done');

    expect(target.texts.get('导入/x/a.md')).toBe('# A\n');
    expect(target.binaries.get('导入/x/pic.png')).toBe(1);
  });

  it('markdown 导入器不额外注入 frontmatter（源本来就是 md）', async () => {
    const root = makeSourceDir({ 'a.md': '# A\n' });
    const target = memoryTarget();
    const ctx = makeContext(root, target);
    const plan = await markdownImporter.scan(ctx);
    await collect(markdownImporter.run(plan, ctx));

    expect(target.texts.get('导入/x/a.md')).toBe('# A\n');
  });

  it('skip 策略跳过已存在项', async () => {
    const root = makeSourceDir({ 'a.md': '# new\n' });
    const target = memoryTarget();
    target.texts.set('导入/x/a.md', 'old');

    const ctx = { ...makeContext(root, target), onConflict: 'skip' as const };
    const plan = applyConflictPolicy(await markdownImporter.scan(ctx), 'skip', (p) =>
      target.texts.has(p),
    );
    const events = await collect(markdownImporter.run(plan, ctx));

    const report = events.at(-1);
    expect(report?.type).toBe('done');
    if (report?.type === 'done') {
      expect(report.report.stats.skipped).toBe(1);
      expect(report.report.stats.ok).toBe(0);
    }
    // 原内容没被覆盖
    expect(target.texts.get('导入/x/a.md')).toBe('old');
  });

  it('rename 策略写到新路径', async () => {
    const root = makeSourceDir({ 'a.md': '# new\n' });
    const target = memoryTarget();
    target.texts.set('导入/x/a.md', 'old');

    const ctx = makeContext(root, target);
    const plan = applyConflictPolicy(await markdownImporter.scan(ctx), 'rename', (p) =>
      target.texts.has(p),
    );
    await collect(markdownImporter.run(plan, ctx));

    expect(target.texts.get('导入/x/a (1).md')).toBe('# new\n');
    expect(target.texts.get('导入/x/a.md')).toBe('old');
  });

  it('overwrite 策略覆盖原路径', async () => {
    const root = makeSourceDir({ 'a.md': '# new\n' });
    const target = memoryTarget();
    target.texts.set('导入/x/a.md', 'old');

    const ctx = { ...makeContext(root, target), onConflict: 'overwrite' as const };
    const plan = applyConflictPolicy(await markdownImporter.scan(ctx), 'overwrite', (p) =>
      target.texts.has(p),
    );
    await collect(markdownImporter.run(plan, ctx));

    expect(target.texts.get('导入/x/a.md')).toBe('# new\n');
  });

  it('同批次同名也按 rename 处理', async () => {
    const root = makeSourceDir({ 'a/x.md': '# 1\n', 'b/x.md': '# 2\n' });
    const target = memoryTarget();
    const ctx = makeContext(root, target, '导入/y');

    const plan = await markdownImporter.scan(ctx);
    // 人为把两个目标改成同一个路径，模拟「不同目录被压平」的场景。
    const modified = {
      ...plan,
      items: plan.items.map((item) => ({ ...item, targetPath: '导入/y/x.md' })),
    };
    const resolved = applyConflictPolicy(modified, 'rename', () => false);
    expect(resolved.items.map((item) => item.targetPath)).toEqual([
      '导入/y/x.md',
      '导入/y/x (1).md',
    ]);
  });

  it('单文件失败不影响其它项', async () => {
    const root = makeSourceDir({ 'good.md': '# ok\n', 'bad.md': '# bad\n' });
    const target = memoryTarget();
    const ctx = makeContext(root, target);

    // 让读取 bad.md 抛错。
    const original = ctx.source.readText.bind(ctx.source);
    ctx.source.readText = async (relPath) => {
      if (relPath === 'bad.md') throw new Error('模拟读取失败');
      return original(relPath);
    };

    const plan = await markdownImporter.scan(ctx);
    const events = await collect(markdownImporter.run(plan, ctx));

    const report = events.at(-1);
    expect(report?.type).toBe('done');
    if (report?.type === 'done') {
      expect(report.report.stats.ok).toBe(1);
      expect(report.report.stats.failed).toBe(1);
      expect(report.report.warnings.some((w) => w.includes('模拟读取失败'))).toBe(true);
    }
    expect(target.texts.has('导入/x/good.md')).toBe(true);
  });

  it('取消后停止并标记 cancelled', async () => {
    const root = makeSourceDir({ 'a.md': '# a\n', 'b.md': '# b\n', 'c.md': '# c\n' });
    const target = memoryTarget();
    const controller = new AbortController();
    const ctx = { ...makeContext(root, target), signal: controller.signal };

    const plan = await markdownImporter.scan(ctx);

    const events: ImportEvent[] = [];
    for await (const event of markdownImporter.run(plan, ctx)) {
      events.push(event);
      // 处理完第一项后取消。
      if (event.type === 'item') controller.abort();
    }

    const report = events.at(-1);
    expect(report?.type).toBe('done');
    if (report?.type === 'done') {
      expect(report.report.cancelled).toBe(true);
      expect(report.report.results).toHaveLength(1);
    }
  });
});
