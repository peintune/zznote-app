/**
 * `tnote` 导入器（IMP-03）：计划与执行。
 *
 * 与 `tnote-convert.test.ts` 分工：那边测「一个节点转成什么 Markdown」，
 * 这边测「一次迁移会发生什么」——计划里的条目数、图片字节是否落盘、
 * frontmatter、失败项的报告方式。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { assetFileName, extOf, parseDataUrl, resolveAsset, setTnoteFetcher } from '../src/index';
import { renderTnote } from '../src/tnote/blocks';
import type { TnoteAssetRef } from '../src/tnote/types';
import { tnoteImporter } from '../src/tnote-importer';
import { cleanup, makeContext, makeSourceDir, memoryTarget } from './helpers';
import type { ImportEvent } from '../src/types';

afterEach(() => {
  cleanup();
  // 默认关网络：迁移正确性不该依赖外部站点是否还活着。
  setTnoteFetcher(null);
});

/** 1x1 透明 PNG。 */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** 造一份 `.tnote` 文本。 */
function tnote(content: unknown[]): string {
  return JSON.stringify({ type: 'doc', content });
}

/** 带 data: 图片的文档。 */
function withDataImage(): string {
  return tnote([
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '旧笔记' }] },
    {
      type: 'paragraph',
      content: [
        {
          type: 'image',
          attrs: { src: `data:image/png;base64,${PNG_BYTES.toString('base64')}`, alt: '图一' },
        },
      ],
    },
    { type: 'paragraph', content: [{ type: 'text', text: '正文内容。' }] },
  ]);
}

/** 收集事件流，返回最终报告。 */
async function runAll(stream: AsyncIterable<ImportEvent>) {
  let report: Extract<ImportEvent, { type: 'done' }>['report'] | null = null;
  for await (const event of stream) {
    if (event.type === 'done') report = event.report;
  }
  return report;
}

describe('tnote 计划', () => {
  it('笔记与图片各一条，图片路径带附件目录', async () => {
    const source = makeSourceDir({ '旧/笔记.tnote': withDataImage() });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '导入/tnote');

    const plan = await tnoteImporter.scan(ctx);

    expect(plan.importerId).toBe('tnote');
    // 目标路径保留源的子目录结构。
    expect(plan.items.map((item) => item.targetPath)).toEqual([
      '导入/tnote/旧/笔记.md',
      expect.stringMatching(/^导入\/tnote\/旧\/附件\/笔记-01-[0-9a-f]{8}\.png$/),
    ]);
    expect(plan.stats.notes).toBe(1);
    expect(plan.stats.attachments).toBe(1);
  });

  it('scan 不读图片字节（远程图也不下载）', async () => {
    let fetched = 0;
    setTnoteFetcher(async () => {
      fetched += 1;
      return new Uint8Array(PNG_BYTES);
    });

    const remote = tnote([
      {
        type: 'paragraph',
        content: [{ type: 'image', attrs: { src: 'https://cdn.example.com/a.png' } }],
      },
    ]);
    const source = makeSourceDir({ 'a.tnote': remote });
    const plan = await tnoteImporter.scan(makeContext(source, memoryTarget()));

    expect(plan.stats.attachments).toBe(1);
    expect(fetched).toBe(0);
    expect(plan.warnings.some((w) => w.includes('远程图片'))).toBe(true);
  });

  it('坏文件只给警告，不中断整批', async () => {
    const source = makeSourceDir({
      'good.tnote': tnote([{ type: 'paragraph', content: [{ type: 'text', text: '好的' }] }]),
      'bad.tnote': 'not json at all',
    });
    const plan = await tnoteImporter.scan(makeContext(source, memoryTarget()));

    expect(plan.stats.notes).toBe(2);
    expect(plan.warnings.some((w) => w.includes('bad.tnote') && w.includes('JSON'))).toBe(true);
  });

  it('目录里没有 .tnote 时明确报错', async () => {
    const source = makeSourceDir({ 'a.md': '# 不是旧版' });
    await expect(tnoteImporter.scan(makeContext(source, memoryTarget()))).rejects.toThrow(
      /没有 \.tnote/,
    );
  });
});

describe('tnote 执行', () => {
  it('data: 图片落盘 + 正文改写为附件相对路径 + 补 frontmatter', async () => {
    const source = makeSourceDir({ '旧/笔记.tnote': withDataImage() });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '导入/tnote');

    const plan = await tnoteImporter.scan(ctx);
    const report = await runAll(tnoteImporter.run(plan, ctx));

    expect(report?.stats.failed).toBe(0);
    expect(report?.stats.ok).toBe(2);

    const markdown = target.texts.get('导入/tnote/旧/笔记.md');
    expect(markdown).toContain('# 旧笔记');
    expect(markdown).toContain('正文内容。');
    // 图片写成相对笔记的路径（同目录下的 `附件/`）。
    expect(markdown).toMatch(/!\[图一\]\(附件\/笔记-01-[0-9a-f]{8}\.png\)/);
    // 中文路径在 YAML 里会被加引号（`\w` 不覆盖中文），这仍然是合法 YAML。
    expect(markdown).toContain('source: "旧/笔记.tnote"');
    expect(markdown).toContain('imported: tnote@');

    const assetPath = plan.items.find((item) => item.kind === 'attachment')!.targetPath;
    expect(target.binaries.get(assetPath)).toBe(PNG_BYTES.byteLength);
  });

  it('本地同名图片被复制（旧版 file:// 绝对路径已失效，按文件名找）', async () => {
    const source = makeSourceDir({
      'pic.png': PNG_BYTES,
      'note.tnote': tnote([
        {
          type: 'paragraph',
          content: [{ type: 'image', attrs: { src: 'file:///Users/old/Library/pic.png' } }],
        },
      ]),
    });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '导入/tnote');

    const plan = await tnoteImporter.scan(ctx);
    const report = await runAll(tnoteImporter.run(plan, ctx));

    expect(report?.stats.failed).toBe(0);
    const assetPath = plan.items.find((item) => item.kind === 'attachment')!.targetPath;
    expect(target.binaries.has(assetPath)).toBe(true);
    expect(target.texts.get('导入/tnote/note.md')).toContain('附件/note-01-');
  });

  it('下载失败：该项报失败，但笔记仍然写成、保留原链接', async () => {
    setTnoteFetcher(null); // 不下载
    const source = makeSourceDir({
      'note.tnote': tnote([
        {
          type: 'paragraph',
          content: [{ type: 'image', attrs: { src: 'https://gone.example.com/x.png' } }],
        },
      ]),
    });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '导入/tnote');

    const plan = await tnoteImporter.scan(ctx);
    const report = await runAll(tnoteImporter.run(plan, ctx));

    expect(report?.stats.failed).toBe(1);
    const failed = report?.results.find((item) => item.status === 'failed');
    expect(failed?.error).toContain('图片未能读取或下载');

    // 正文还在，链接是原始的。
    const markdown = target.texts.get('导入/tnote/note.md') ?? '';
    expect(markdown).toContain('https://gone.example.com/x.png');
  });

  it('下载成功时图片落盘并改写', async () => {
    setTnoteFetcher(async () => new Uint8Array(PNG_BYTES));
    const source = makeSourceDir({
      'note.tnote': tnote([
        {
          type: 'paragraph',
          content: [{ type: 'image', attrs: { src: 'https://cdn.example.com/a.png' } }],
        },
      ]),
    });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '导入/tnote');

    const plan = await tnoteImporter.scan(ctx);
    const report = await runAll(tnoteImporter.run(plan, ctx));

    expect(report?.stats.failed).toBe(0);
    const markdown = target.texts.get('导入/tnote/note.md') ?? '';
    expect(markdown).toContain('附件/note-01-');
    expect(markdown).not.toContain('cdn.example.com');
  });

  it('内容为空的笔记也写成文件（不静默丢失）', async () => {
    const source = makeSourceDir({ 'empty.tnote': tnote([]) });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '导入/tnote');

    const plan = await tnoteImporter.scan(ctx);
    await runAll(tnoteImporter.run(plan, ctx));

    const markdown = target.texts.get('导入/tnote/empty.md') ?? '';
    expect(markdown).toContain('imported: tnote@');
  });
});

describe('附件工具', () => {
  it('data URL 解析出字节与扩展名', () => {
    const ref: TnoteAssetRef = {
      index: 0,
      src: `data:image/png;base64,${PNG_BYTES.toString('base64')}`,
      alt: '',
    };
    const resolved = parseDataUrl(ref.src);
    expect(resolved?.ext).toBe('.png');
    expect(resolved?.bytes.byteLength).toBe(PNG_BYTES.byteLength);
  });

  it('非 base64 与非法 data URL 返回 null', () => {
    expect(parseDataUrl('data:text/plain,hello')).toBeNull();
    expect(parseDataUrl('https://a.com/x.png')).toBeNull();
    expect(parseDataUrl('data:image/png;base64,')).toBeNull();
  });

  it('扩展名兜底为 .png，且不把域名后缀当扩展名', () => {
    expect(extOf('a/b.JPG')).toBe('.jpg');
    expect(extOf('https://a.com/x')).toBe('.png');
    expect(extOf('https://a.com/x.webp?w=1')).toBe('.png');
  });

  it('文件名稳定：同一 src 生成同样的名字', () => {
    const ref: TnoteAssetRef = { index: 0, src: 'data:image/png;base64,AAA', alt: '' };
    const first = assetFileName('笔记', ref, '.png');
    expect(assetFileName('笔记', ref, '.png')).toBe(first);
    // 序号不同则名字不同，避免同页多图互相覆盖。
    const second = assetFileName('笔记', { ...ref, index: 1 }, '.png');
    expect(second).not.toBe(first);
  });

  it('缺失的本地文件返回 null', async () => {
    const ref: TnoteAssetRef = { index: 0, src: 'missing.png', alt: '' };
    expect(await resolveAsset(ref, async () => null, null)).toBeNull();
  });

  it('空 src 直接返回 null', async () => {
    const ref: TnoteAssetRef = { index: 0, src: '   ', alt: '' };
    expect(await resolveAsset(ref, async () => null, null)).toBeNull();
  });
});

describe('渲染与图片序号一致', () => {
  it('两次渲染得到同样的图片序号（计划与执行必须对齐）', () => {
    const doc = {
      type: 'doc' as const,
      content: [
        { type: 'paragraph', content: [{ type: 'image', attrs: { src: 'a.png' } }] },
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'image', attrs: { src: 'b.png' } }] }],
        },
      ],
    };
    const first = renderTnote(doc).assets;
    const second = renderTnote(doc).assets;
    expect(first).toEqual(second);
    expect(first.map((ref) => ref.src)).toEqual(['a.png', 'b.png']);
  });
});
