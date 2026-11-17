/**
 * ENEX（印象笔记）导入的核心测试（IMP-04）。
 *
 * fixture 按 ENEX 格式规范手写（真实样本待人工验证，见 ADR 遗留）。
 * 重点测**容易错的地方**：CDATA 里的转义、en-media 的 hash 对应、
 * en-todo 的勾选状态、YAML frontmatter 的冒号转义。
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  EnexError,
  enexImporter,
  parseEnex,
  parseEnexNote,
  parseEnexTime,
  renderEnexNote,
} from '../src/index';
import { cleanup, makeContext, makeSourceDir, memoryTarget } from './helpers';

/** 一条带标签、任务、图片的完整笔记（hash 是 `abc` 的 base64 = `YWJj`）。 */
const NOTE_WITH_ALL = `<?xml version="1.0" encoding="UTF-8"?>
<en-export>
  <note>
    <title>缓存策略</title>
    <created>20240115T080000Z</created>
    <tag>技术</tag>
    <tag>缓存</tag>
    <noteattributes>
      <source-url>https://example.com/post?a=1</source-url>
    </noteattributes>
    <content><![CDATA[<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">
<en-note>要点：<br/>
<en-todo checked="true">读缓存</en-todo>
<en-todo>写缓存</en-todo>
<en-media type="image/png" hash="616263"/>
</en-note>]]></content>
    <resource>
      <data mime="image/png"><![CDATA[aW1hZ2VkYXRh]]></data>
      <hash>YWJj</hash>
      <resource-attributes>
        <file-name>diagram.png</file-name>
      </resource-attributes>
    </resource>
  </note>
</en-export>`;

describe('ENEX 格式解析', () => {
  it('parseEnexTime 转换 Evernote 时间格式', () => {
    expect(parseEnexTime('20240115T080000Z')).toBe('2024-01-15T08:00:00Z');
    expect(parseEnexTime('bad')).toBe('');
  });

  it('解析标题、标签、时间、来源 URL', () => {
    const note = parseEnexNote(NOTE_WITH_ALL);
    expect(note.title).toBe('缓存策略');
    expect(note.tags).toEqual(['技术', '缓存']);
    expect(note.created).toBe('2024-01-15T08:00:00Z');
    expect(note.sourceUrl).toBe('https://example.com/post?a=1');
  });

  it('资源按 hash 对应，file-name 优先于 mime 推断', () => {
    const note = parseEnexNote(NOTE_WITH_ALL);
    expect(note.resources).toHaveLength(1);
    expect(note.resources[0]!.hash).toBe('616263'); // base64 YWJj → hex 616263
    expect(note.resources[0]!.fileName).toBe('diagram.png');
    expect(note.resources[0]!.base64).toBe('aW1hZ2VkYXRh');
  });

  it('en-todo 转 Markdown 任务，勾选状态保留', () => {
    const note = parseEnexNote(NOTE_WITH_ALL);
    const markdown = renderEnexNote(note, '附件');
    expect(markdown).toContain('- [x] 读缓存');
    expect(markdown).toContain('- [ ] 写缓存');
  });

  it('en-media 按 hash 换成图片引用', () => {
    const note = parseEnexNote(NOTE_WITH_ALL);
    const markdown = renderEnexNote(note, '附件');
    expect(markdown).toContain('![diagram.png](附件/diagram.png)');
  });

  it('frontmatter 转义 URL 的冒号（YAML 嵌套问题）', () => {
    const note = parseEnexNote(NOTE_WITH_ALL);
    const markdown = renderEnexNote(note, '附件');
    // source 值含冒号，必须带引号。
    expect(markdown).toContain('source: "https://example.com/post?a=1"');
  });

  it('流式解析多条笔记', async () => {
    const enex = NOTE_WITH_ALL.replace(
      '</en-export>',
      `<note><title>第二条</title><content><![CDATA[<en-note>正文乙</en-note>]]></content></note></en-export>`,
    );
    const notes = [];
    for await (const note of parseEnex(enex)) notes.push(note);
    expect(notes.map((note) => note.title)).toEqual(['缓存策略', '第二条']);
  });

  it('未闭合的 note 报错而不是静默丢弃', async () => {
    const broken = '<en-export><note><title>截断';
    const collect = async (): Promise<number> => {
      let count = 0;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- 只数个数，不消费值
      for await (const note of parseEnex(broken)) count += 1;
      return count;
    };
    await expect(collect()).rejects.toThrow(EnexError);
  });

  it('hash 对不上时保留注释占位而不是丢内容', () => {
    const broken = NOTE_WITH_ALL.replace('hash="616263"', 'hash="000000"');
    const note = parseEnexNote(broken);
    const markdown = renderEnexNote(note, '附件');
    expect(markdown).toContain('附件缺失');
  });
});

describe('ENEX 导入器', () => {
  it('scan 产出笔记与附件计划，目标在以文件名命名的子目录下', async () => {
    const source = makeSourceDir({ '我的笔记本.enex': NOTE_WITH_ALL });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await enexImporter.scan(ctx);

    const notes = plan.items.filter((item) => item.kind === 'note');
    const attachments = plan.items.filter((item) => item.kind === 'attachment');
    expect(notes).toHaveLength(1);
    expect(attachments).toHaveLength(1);
    expect(notes[0]!.targetPath).toContain('我的笔记本/缓存策略.md');
    expect(attachments[0]!.targetPath).toContain('我的笔记本/附件/diagram.png');
  });

  it('同标题的两条笔记自动去重', async () => {
    const enex = NOTE_WITH_ALL.replace(
      '</en-export>',
      `<note><title>缓存策略</title><content><![CDATA[<en-note>另一篇同名</en-note>]]></content></note></en-export>`,
    );
    const source = makeSourceDir({ '笔记.enex': enex });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await enexImporter.scan(ctx);
    const notes = plan.items.filter((item) => item.kind === 'note');
    expect(notes).toHaveLength(2);
    expect(new Set(notes.map((item) => item.targetPath)).size).toBe(2);
  });

  it('run 写出 Markdown 与图片二进制', async () => {
    const source = makeSourceDir({ '我的笔记本.enex': NOTE_WITH_ALL });
    const target = memoryTarget();
    const ctx = makeContext(source, target, '');
    const plan = await enexImporter.scan(ctx);

    const events = [];
    for await (const event of enexImporter.run(plan, ctx)) events.push(event);
    const done = events.at(-1);
    expect(done?.type).toBe('done');
    if (done?.type !== 'done') return;
    expect(done.report.stats.ok).toBe(1);
    expect(done.report.stats.failed).toBe(0);

    // 写出的内容正确。
    const noteTarget = plan.items.find((item) => item.kind === 'note')!.targetPath;
    const markdown = target.texts.get(noteTarget) ?? '';
    expect(markdown).toContain('# 缓存策略');
    expect(markdown).toContain('- [x] 读缓存');
    expect(markdown).toContain('![diagram.png](附件/diagram.png)');

    const attachmentTarget = plan.items.find((item) => item.kind === 'attachment')!.targetPath;
    // base64 aW1hZ2VkYXRh = 'imagedata' 9 字节。
    expect(target.binaries.get(attachmentTarget)).toBe(9);
  });
});

afterEach(cleanup);
