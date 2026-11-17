/**
 * PDF 正文进索引（AI-13）。
 *
 * 此前 PDF 只有文件名进索引：一个库里 2249 个 PDF、0 个能按内容找到。
 *
 * 用**现场构造的真实合法 PDF**（`helpers/make-pdf.ts`，带 xref、可被 pdf.js 解析），
 * 不用二进制 fixture。损坏、扫描件、超大、不是 PDF 这几类都是真实库里实际遇到过的情况
 * （最后一类：一个 `.pdf` 其实是 HTML）。
 */

import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { VaultIndexer } from '../src/indexer';
import {
  MAX_PDF_BYTES,
  PDF_TEXT_VERSION,
  extractPdfText,
  markPdfsForReextraction,
} from '../src/pdf-text';
import { openIndexDatabase } from '../src/schema';
import { makePdf, makeScannedPdf } from './helpers/make-pdf';

const roots: string[] = [];
const indexers: VaultIndexer[] = [];

function vault(files: Record<string, Buffer | string> = {}): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-pdf-'));
  roots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  return root;
}

function indexer(root: string): VaultIndexer {
  const instance = new VaultIndexer({ vaultRoot: root });
  indexers.push(instance);
  return instance;
}

afterEach(() => {
  for (const instance of indexers.splice(0)) instance.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('extractPdfText', () => {
  it('抽出每一页的文字', async () => {
    const root = vault({ 'a.pdf': makePdf(['Hello zebra quokka', 'Second page narwhal']) });
    const { text, skipped } = await extractPdfText(path.join(root, 'a.pdf'));
    expect(skipped).toBeUndefined();
    expect(text).toContain('zebra');
    expect(text).toContain('narwhal');
  });

  it('空白折叠成单个空格：版面换行不是语义换行', async () => {
    const root = vault({ 'a.pdf': makePdf(['one', 'two']) });
    const { text } = await extractPdfText(path.join(root, 'a.pdf'));
    expect(text).not.toMatch(/\s{2,}/);
    expect(text).not.toContain('\n');
  });

  it('扫描件（没有文字层）：返回空串并标明原因，不是错误', async () => {
    const root = vault({ 'scan.pdf': makeScannedPdf(3) });
    const result = await extractPdfText(path.join(root, 'scan.pdf'));
    expect(result.text).toBe('');
    expect(result.skipped).toBe('no-text-layer');
  });

  it.each([
    ['截断', (d: Buffer) => d.subarray(0, Math.floor(d.length / 2))],
    ['头对内容乱', () => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2048, 7)])],
    ['空文件', () => Buffer.alloc(0)],
    // 真实库里就有：扩展名 .pdf，内容是 HTML。
    ['其实是 HTML', () => Buffer.from('<!doctype html><html><body>hi</body></html>')],
  ])('损坏或不是 PDF（%s）：不抛错，返回空串', async (_name, corrupt) => {
    const root = vault({ 'x.pdf': corrupt(makePdf(['some words here'])) });
    const result = await extractPdfText(path.join(root, 'x.pdf'));
    expect(result.text).toBe('');
    expect(result.skipped).toBe('unreadable');
  });

  it('文件不存在：不抛错', async () => {
    const result = await extractPdfText('/不存在/的/文件.pdf');
    expect(result.text).toBe('');
    expect(result.skipped).toBe('unreadable');
  });

  it('超过大小上限的不抽（不读进内存）', async () => {
    const root = vault();
    const big = path.join(root, 'big.pdf');
    // 稀疏文件：声明很大，实际不占盘，也不会被读——大小检查在读之前。
    const { openSync, ftruncateSync, closeSync } = await import('node:fs');
    const fd = openSync(big, 'w');
    ftruncateSync(fd, MAX_PDF_BYTES + 1);
    closeSync(fd);
    const result = await extractPdfText(big);
    expect(result.text).toBe('');
    expect(result.skipped).toBe('too-large');
  });

  it('恰好在上限内的会被尝试（边界）', async () => {
    const root = vault({ 'ok.pdf': makePdf(['boundary']) });
    expect((await extractPdfText(path.join(root, 'ok.pdf'))).skipped).toBeUndefined();
  });
});

describe('建索引：PDF 内容可被全文检索', () => {
  it('按 PDF 里的词能搜到，命中片段是正文', async () => {
    const root = vault({
      '合同/协议.pdf': makePdf(['The indemnification clause survives termination']),
      '笔记.md': '# 笔记\n\nunrelated words only.\n',
    });
    const idx = indexer(root);
    await idx.reindexAll();

    const hits = await idx.search('indemnification');
    expect(hits.map((hit) => hit.path)).toEqual(['合同/协议.pdf']);
    expect(hits[0]!.text).toContain('indemnification clause');
  });

  it('多页 PDF：每一页的内容都能搜到', async () => {
    const root = vault({ 'doc.pdf': makePdf(['alpha first', 'bravo second', 'charlie third']) });
    const idx = indexer(root);
    await idx.reindexAll();
    for (const word of ['alpha', 'bravo', 'charlie']) {
      expect((await idx.search(word)).map((hit) => hit.path)).toEqual(['doc.pdf']);
    }
  });

  it('扫描件：仍然进索引（能按文件名找到），只是没有正文块', async () => {
    const root = vault({ 'scan-report.pdf': makeScannedPdf(2) });
    const idx = indexer(root);
    await idx.reindexAll();
    expect((await idx.searchFileNames('scan-report')).map((f) => f.path)).toEqual([
      'scan-report.pdf',
    ]);
    expect(await idx.search('anything')).toEqual([]);
  });

  it('损坏的 PDF 不会让整个索引失败，同库的其他文件正常', async () => {
    const errors: unknown[] = [];
    const root = vault({
      'bad.pdf': Buffer.from('<html>not a pdf</html>'),
      'good.pdf': makePdf(['findable giraffe content']),
      'note.md': '# 笔记\n\nmarkdown still works zeppelin.\n',
    });
    const idx = new VaultIndexer({ vaultRoot: root, onError: (e) => errors.push(e) });
    indexers.push(idx);
    await idx.reindexAll();

    expect(errors).toEqual([]);
    expect((await idx.search('giraffe')).map((h) => h.path)).toEqual(['good.pdf']);
    expect((await idx.search('zeppelin')).map((h) => h.path)).toEqual(['note.md']);
    // 损坏的那个仍能按文件名找到。
    expect((await idx.searchFileNames('bad')).map((f) => f.path)).toEqual(['bad.pdf']);
  });

  it('PDF 内容变了：重新索引后旧词搜不到、新词能搜到', async () => {
    const root = vault({ 'doc.pdf': makePdf(['original walrus text']) });
    const idx = indexer(root);
    await idx.reindexAll();
    expect((await idx.search('walrus')).length).toBeGreaterThan(0);

    // 内容与大小都变（mtime+size 快路径会放行）。
    writeFileSync(path.join(root, 'doc.pdf'), makePdf(['replaced platypus text and more words']));
    await idx.updateFile('doc.pdf');

    expect(await idx.search('walrus')).toEqual([]);
    expect((await idx.search('platypus')).map((h) => h.path)).toEqual(['doc.pdf']);
  });

  it('PDF 内容没变（只是 mtime 变了）：不重复写块', async () => {
    const content = makePdf(['stable ocelot text']);
    const root = vault({ 'doc.pdf': content });
    const idx = indexer(root);
    await idx.reindexAll();
    const before = (await idx.status()).chunks;

    // 同样的字节、新的 mtime：走 hash 相同的快路径。
    const { utimesSync } = await import('node:fs');
    utimesSync(path.join(root, 'doc.pdf'), new Date(), new Date(Date.now() + 5000));
    expect(await idx.updateFile('doc.pdf')).toBe(false);
    expect((await idx.status()).chunks).toBe(before);
  });
});

describe('PDF 正文按纯文本切块，不按 Markdown', () => {
  /*
    破坏性验证抓到的盲区：把 PDF 正文交给 Markdown 切块器，原有测试全绿。

    PDF 抽出的文字折叠成一行后，如果碰巧以「# 」开头（页眉、章节号 `# 1 Introduction`、
    引用编号），Markdown 切块器会把**整段全文当成一个标题**：`headingPath` 变成几百字的正文，
    `#` 被吃掉。标题在检索里权重是正文的 2~4 倍（`bm25(chunks_fts, 4.0, 2.0, 1.0)`），
    于是这份 PDF 的排名被无端抬高，命中片段也不再是原文。
  */
  it('以「# 」开头的 PDF 正文：不产生标题路径，原文里的 # 保留', async () => {
    const body = `# 1 Introduction The model is trained on data. ${'filler words continue here '.repeat(30)}`;
    const root = vault({ 'paper.pdf': makePdf([body]) });
    const idx = indexer(root);
    await idx.reindexAll();

    const hits = await idx.search('Introduction');
    expect(hits).toHaveLength(1);
    // 不是标题：headingPath 为空，而不是整段正文。
    expect(hits[0]!.headingPath).toBe('');
    // 命中片段是原文，`#` 还在（纯文本切块不解析 Markdown 语法）。
    expect(hits[0]!.text).toContain('# 1 Introduction');
  });

  it('含 Markdown 语法字符的 PDF 正文（强调标记）按字面保留', async () => {
    // 不用反引号：测试夹具里的 Helvetica 标准编码会把 ` 画成弯引号 ‘，
    // 抽出来就不是 `，那是夹具的字体编码问题，不是切块问题。用 `**`、`_` 这类 ASCII 标记。
    const root = vault({
      'p.pdf': makePdf(['Use **bold** and _under_ and [link](x) markers literally in this text']),
    });
    const idx = indexer(root);
    await idx.reindexAll();
    const [hit] = await idx.search('literally');
    expect(hit!.text).toContain('**bold**');
    expect(hit!.text).toContain('_under_');
    expect(hit!.text).toContain('[link](x)');
  });
});

describe('问答范围：PDF 属于文档类', () => {
  it('文档类范围里能搜到 PDF，代码类不会', async () => {
    const { DOCUMENT_KINDS } = await import('../src/scope');
    const root = vault({
      'paper.pdf': makePdf(['gradient descent converges slowly']),
      'src/train.ts': 'const gradient = 1; // gradient descent\n',
    });
    const idx = indexer(root);
    await idx.reindexAll();
    const docs = await idx.search('gradient', 10, { kinds: DOCUMENT_KINDS });
    expect(docs.map((hit) => hit.path)).toEqual(['paper.pdf']);
  });
});

describe('存量索引：已经按「只有文件名」索引过的 PDF', () => {
  /**
   * 用户的真实情形：升级前 PDF 以 `bin:size:mtime` 为 hash、没有任何块进了索引。
   * 增量索引按 `mtime+size` 快路径跳过没变的文件，所以不处理的话，
   * 升级之后这些 PDF 永远不会被重新抽取——这张卡对已有的库就等于没做。
   */
  function downgradeToFilenameOnly(root: string, relPath: string): void {
    const { db } = openIndexDatabase(root);
    try {
      const row = db.prepare('SELECT id, size, mtime FROM files WHERE path = ?').get(relPath);
      const id = Number(row?.id);
      for (const chunk of db.prepare('SELECT id FROM chunks WHERE file_id = ?').all(id)) {
        db.prepare('DELETE FROM chunks_fts WHERE rowid = ?').run(Number(chunk.id));
      }
      db.prepare('DELETE FROM chunks WHERE file_id = ?').run(id);
      db.prepare('UPDATE files SET hash = ? WHERE id = ?').run(
        `bin:${row?.size}:${row?.mtime}`,
        id,
      );
      // 回到「迁移前」：没有版本记录。
      db.prepare("DELETE FROM meta WHERE key = 'pdf_text_version'").run();
    } finally {
      db.close();
    }
  }

  it('升级后重新扫描：旧的「只有文件名」的 PDF 会被补上正文', async () => {
    const root = vault({ 'old.pdf': makePdf(['legacy axolotl document body']) });
    const first = indexer(root);
    await first.reindexAll();
    first.close();
    indexers.pop();

    downgradeToFilenameOnly(root, 'old.pdf');

    const second = indexer(root);
    await second.reindexAll();
    expect((await second.search('axolotl')).map((hit) => hit.path)).toEqual(['old.pdf']);
  });

  it('迁移只做一次：之后的扫描不再重读每个 PDF', async () => {
    const root = vault({ 'a.pdf': makePdf(['stable capybara body']) });
    const first = indexer(root);
    await first.reindexAll();
    first.close();
    indexers.pop();

    const { db } = openIndexDatabase(root);
    try {
      // 迁移完成后版本号已记下。
      expect(
        Number(db.prepare("SELECT value FROM meta WHERE key = 'pdf_text_version'").get()?.value),
      ).toBe(PDF_TEXT_VERSION);
      // 此后 PDF 的 mtime 没被置零：快路径仍然生效。
      expect(
        Number(db.prepare("SELECT mtime FROM files WHERE path = 'a.pdf'").get()?.mtime),
      ).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });

  it('迁移只动「没有正文的 PDF」：md、图片、已有正文的 PDF 都不受影响', async () => {
    // 同一个库里放三类文件，才能分出「误伤所有文件」和「误伤已有正文的 PDF」两种写错。
    const root = vault({
      'n.md': '# 笔记\n\nplain text.\n',
      'done.pdf': makePdf(['already extracted ibis body']),
      'old.pdf': makePdf(['legacy only filename']),
      // 图片天生没有块。必须有这样一个「没有块的非 PDF」：
      // `NOT EXISTS (没有块)` 在只有 md 与 PDF 的库里恰好只匹配 old.pdf，
      // 此时去掉 `kind = 'pdf'` 限定结果相同——分不出「只动 PDF」和「动所有没块的文件」。
      // （破坏性验证发现的：去掉 kind 限定后原有测试仍全绿。）
      'pic.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    const first = indexer(root);
    await first.reindexAll();
    first.close();
    indexers.pop();
    downgradeToFilenameOnly(root, 'old.pdf'); // 只有 old.pdf 退回「只有文件名」

    const mtimes = (): Record<string, number> => {
      const { db } = openIndexDatabase(root);
      try {
        const rows = db.prepare('SELECT path, mtime FROM files').all();
        return Object.fromEntries(rows.map((row) => [String(row.path), Number(row.mtime)]));
      } finally {
        db.close();
      }
    };
    const before = mtimes();

    // 只跑迁移，不扫描：直接看迁移本身动了谁。
    const { db } = openIndexDatabase(root);
    let marked: number;
    try {
      marked = markPdfsForReextraction(db);
    } finally {
      db.close();
    }
    const after = mtimes();

    expect(marked).toBe(1);
    expect(after['old.pdf']).toBe(0); // 被标记：下次扫描会重读
    expect(after['n.md']).toBe(before['n.md']); // md 不动
    expect(after['done.pdf']).toBe(before['done.pdf']); // 已有正文的 PDF 不动
    expect(after['pic.png']).toBe(before['pic.png']); // 没有块的非 PDF 也不动
  });
});
