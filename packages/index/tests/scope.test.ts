/**
 * 检索范围（AI-12）。
 *
 * 纯函数（`inScope`、`fetchWindow`）直接断言；`searchChunks` 用**真实索引库**测，
 * 因为范围过滤和 FTS 子查询的交互（先排序取前 N 条再过滤）只有真库才能暴露。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { VaultIndexer } from '../src/indexer';
import {
  DOCUMENT_KINDS,
  FILE_OVERFETCH_ROWS,
  OVERFETCH_ROWS,
  fetchWindow,
  inScope,
  isUnscoped,
} from '../src/scope';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function vault(notes: Record<string, string>): Promise<VaultIndexer> {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-scope-'));
  roots.push(root);
  for (const [relPath, content] of Object.entries(notes)) {
    const file = path.join(root, relPath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  const indexer = new VaultIndexer({ vaultRoot: root });
  await indexer.reindexAll();
  return indexer;
}

describe('inScope', () => {
  it('没有范围时一切都在范围内', () => {
    expect(inScope('a/b.ts', 'code', undefined)).toBe(true);
    expect(inScope('a/b.ts', 'code', {})).toBe(true);
    expect(isUnscoped({})).toBe(true);
    expect(isUnscoped({ file: 'a.md' })).toBe(false);
  });

  it('按类型过滤', () => {
    const scope = { kinds: DOCUMENT_KINDS };
    expect(inScope('笔记.md', 'md', scope)).toBe(true);
    expect(inScope('合同.pdf', 'pdf', scope)).toBe(true);
    expect(inScope('lib.h', 'code', scope)).toBe(false);
    expect(inScope('index.html', 'html', scope)).toBe(false);
    expect(inScope('图.png', 'image', scope)).toBe(false);
  });

  it('单文件：只认完全相同的路径，同名文件在别的目录也不算', () => {
    const scope = { file: '项目/方案.md' };
    expect(inScope('项目/方案.md', 'md', scope)).toBe(true);
    expect(inScope('归档/方案.md', 'md', scope)).toBe(false);
    expect(inScope('项目/方案.md.bak', 'md', scope)).toBe(false);
  });

  it('文件夹：按目录边界，「笔记」不能命中「笔记本/」', () => {
    const scope = { folder: '笔记' };
    expect(inScope('笔记/a.md', 'md', scope)).toBe(true);
    expect(inScope('笔记/子目录/b.md', 'md', scope)).toBe(true);
    // 文件夹范围最常见的错：前缀匹配没带 `/`。
    expect(inScope('笔记本/c.md', 'md', scope)).toBe(false);
    expect(inScope('笔记.md', 'md', scope)).toBe(false);
  });

  it('空字符串文件夹表示库根，不限制', () => {
    expect(inScope('任何/地方.md', 'md', { folder: '' })).toBe(true);
  });

  it('多个维度同时生效（取交集）', () => {
    const scope = { kinds: ['md'], folder: '工作' };
    expect(inScope('工作/a.md', 'md', scope)).toBe(true);
    expect(inScope('工作/a.pdf', 'pdf', scope)).toBe(false);
    expect(inScope('生活/a.md', 'md', scope)).toBe(false);
  });
});

describe('fetchWindow', () => {
  it('无范围时就是 limit，行为与改动前一致', () => {
    expect(fetchWindow(24, undefined)).toBe(24);
    expect(fetchWindow(24, {})).toBe(24);
  });

  it('有范围时过取；单文件用更大的窗口', () => {
    expect(fetchWindow(24, { kinds: DOCUMENT_KINDS })).toBe(OVERFETCH_ROWS);
    expect(fetchWindow(24, { folder: 'a' })).toBe(OVERFETCH_ROWS);
    expect(fetchWindow(24, { file: 'a.md' })).toBe(FILE_OVERFETCH_ROWS);
  });

  it('limit 比窗口还大时以 limit 为准', () => {
    expect(fetchWindow(50_000, { kinds: ['md'] })).toBe(50_000);
  });
});

describe('searchChunks（真实索引）', () => {
  // 代码文件和笔记都含「签名证书」：不过滤时代码会占位。
  const notes = {
    '笔记/发布.md': '# 发布\n\n签名证书放在 GitHub Secrets 里。\n',
    '笔记/备忘.md': '# 备忘\n\n签名证书的有效期是一年。\n',
    '笔记本/杂记.md': '# 杂记\n\n签名证书过期要续。\n',
    '日记/今天.md': '# 今天\n\n今天处理了签名证书。\n',
    'src/sign.ts': 'const 签名证书 = load("签名证书");\n// 签名证书\n',
    'src/cert.py': 'def 签名证书():\n    return "签名证书"\n',
    'web/page.html': '<p>签名证书</p>\n',
  };

  it('不带范围：代码和网页也会命中（保持旧行为）', async () => {
    const indexer = await vault(notes);
    const hits = await indexer.search('签名证书', 20);
    const paths = hits.map((hit) => hit.path);
    expect(paths).toContain('src/sign.ts');
    expect(paths).toContain('笔记/发布.md');
    indexer.close();
  });

  it('文档类范围：代码与网页被排除，笔记保留', async () => {
    const indexer = await vault(notes);
    const hits = await indexer.search('签名证书', 20, { kinds: DOCUMENT_KINDS });
    const paths = hits.map((hit) => hit.path);
    expect(paths.length).toBe(4);
    expect(paths.every((p) => p.endsWith('.md'))).toBe(true);
    expect(paths).not.toContain('src/sign.ts');
    expect(paths).not.toContain('web/page.html');
    indexer.close();
  });

  it('单文件范围：只有这一篇的块', async () => {
    const indexer = await vault(notes);
    const hits = await indexer.search('签名证书', 20, { file: '笔记/备忘.md' });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.path === '笔记/备忘.md')).toBe(true);
    indexer.close();
  });

  it('文件夹范围按目录边界：「笔记」不含「笔记本」', async () => {
    const indexer = await vault(notes);
    const hits = await indexer.search('签名证书', 20, { folder: '笔记' });
    const paths = hits.map((hit) => hit.path).sort();
    // 期望值也用同一个 sort：别手写顺序，中文按码点排序不是直觉上的顺序。
    expect(paths).toEqual(['笔记/备忘.md', '笔记/发布.md'].sort());
    indexer.close();
  });

  it('范围内没有命中就返回空，不放宽到范围外', async () => {
    const indexer = await vault(notes);
    // 「日记/今天.md」里没有「续」，别的笔记有：只问这一篇时不能把别的笔记的内容给出来。
    expect(await indexer.search('续', 20, { file: '日记/今天.md' })).toEqual([]);
    indexer.close();
  });

  it('范围里的结果仍按相关性排序', async () => {
    const indexer = await vault(notes);
    const hits = await indexer.search('签名证书', 20, { kinds: DOCUMENT_KINDS });
    const scores = hits.map((hit) => hit.score);
    // bm25 越小越相关；升序即相关性降序。
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
    indexer.close();
  });

  it('limit 生效：范围内命中多于 limit 时只返回 limit 条', async () => {
    const indexer = await vault(notes);
    const hits = await indexer.search('签名证书', 2, { kinds: DOCUMENT_KINDS });
    expect(hits).toHaveLength(2);
    indexer.close();
  });

  it('过取窗口：范围外的块把前 N 条占满时，范围内的仍能被捞出来', async () => {
    // 造 60 个代码文件，每个都比笔记更「相关」（词频高），再放 1 篇笔记。
    const many: Record<string, string> = {
      '笔记/唯一.md': '# 唯一\n\n签名证书只在这里提到一次。\n',
    };
    for (let i = 0; i < 60; i += 1) {
      many[`src/f${i}.ts`] = `${'签名证书 '.repeat(30)}\n`;
    }
    const indexer = await vault(many);

    // 不过滤、只取前 5：全是代码，那篇笔记排不进来——这正是用户遇到的问题。
    const unscoped = await indexer.search('签名证书', 5);
    expect(unscoped.some((hit) => hit.path === '笔记/唯一.md')).toBe(false);

    // 过取后过滤：笔记被捞出来。
    const scoped = await indexer.search('签名证书', 5, { kinds: DOCUMENT_KINDS });
    expect(scoped.map((hit) => hit.path)).toEqual(['笔记/唯一.md']);
    indexer.close();
  });
});
