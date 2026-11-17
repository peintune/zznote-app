/**
 * 导入框架的安全规则与扫描逻辑（IMP-01）。
 *
 * 执行流程（冲突策略、进度流、取消、报告）在 `execute.test.ts`。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { createDirectorySource, walkSource } from '../src/directory-source';
import { markdownImporter } from '../src/markdown-importer';
import {
  LIMITS,
  checkBatchLimits,
  checkRelativePath,
  resolveConflict,
  sanitizeFileName,
  splitPath,
  suggestTargetDir,
  withImportMeta,
} from '../src/safety';
import { cleanup, makeContext, makeSourceDir, memoryTarget } from './helpers';

afterEach(cleanup);

describe('checkRelativePath', () => {
  it('接受正常的相对路径', () => {
    for (const value of ['a.md', 'dir/a.md', '中文 目录/笔记.md', './a.md']) {
      expect(checkRelativePath(value).ok, value).toBe(true);
    }
  });

  it('拒绝路径穿越', () => {
    expect(checkRelativePath('../a.md').ok).toBe(false);
    expect(checkRelativePath('dir/../../a.md').ok).toBe(false);
    // 保守策略：出现 `..` 一律拒绝。
    // 净结果虽然可能在内部（`dir/../a.md`），但要求调用方先规范化，
    // 比在安全函数里做「规范化后再判断」更难出错——省下的那点便利不值得。
    expect(checkRelativePath('dir/../a.md').ok).toBe(false);
  });

  it('拒绝绝对路径与盘符', () => {
    expect(checkRelativePath('/etc/passwd').ok).toBe(false);
    expect(checkRelativePath('C:\\Windows\\x').ok).toBe(false);
    expect(checkRelativePath('\\\\server\\share').ok).toBe(false);
  });

  it('拒绝控制字符与空路径', () => {
    expect(checkRelativePath('').ok).toBe(false);
    expect(checkRelativePath('a\u0000b.md').ok).toBe(false);
  });

  it('拒绝过深目录', () => {
    expect(checkRelativePath('a/'.repeat(40) + 'x.md').ok).toBe(false);
  });
});

describe('checkBatchLimits', () => {
  it('正常批次通过', () => {
    expect(checkBatchLimits([{ path: 'a.md', size: 100 }]).ok).toBe(true);
  });

  it('文件数超限被拒', () => {
    const entries = Array.from({ length: LIMITS.maxFiles + 1 }, (_, index) => ({
      path: `f${index}.md`,
      size: 1,
    }));
    const result = checkBatchLimits(entries);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('文件数');
  });

  it('单文件超 200MB 被拒', () => {
    const result = checkBatchLimits([{ path: 'big.bin', size: LIMITS.maxFileBytes + 1 }]);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('200MB');
  });

  it('总大小超 5GB 被拒', () => {
    // 用少量大文件触发，避免构造 10 万个条目拖慢测试。
    const each = LIMITS.maxFileBytes;
    const count = Math.ceil(LIMITS.maxTotalBytes / each) + 1;
    const entries = Array.from({ length: count }, (_, index) => ({
      path: `f${index}.bin`,
      size: each,
    }));
    const result = checkBatchLimits(entries);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('5GB');
  });

  it('危险的路径会让整批被拒', () => {
    expect(checkBatchLimits([{ path: '../evil.md', size: 10 }]).ok).toBe(false);
  });
});

describe('sanitizeFileName', () => {
  it('替换非法字符', () => {
    expect(sanitizeFileName('a<b>c:d"e|f?g*h')).toBe('a-b-c-d-e-f-g-h');
  });

  it('去掉结尾的点和空格（Windows 会吞掉）', () => {
    expect(sanitizeFileName('名字...')).toBe('名字');
    expect(sanitizeFileName('名字   ')).toBe('名字');
  });

  it('空名给默认值', () => {
    expect(sanitizeFileName('')).toBe('未命名');
    expect(sanitizeFileName('   ')).toBe('未命名');
  });

  it('保留中文', () => {
    expect(sanitizeFileName('中文笔记')).toBe('中文笔记');
  });

  it('超长名截断', () => {
    expect(Array.from(sanitizeFileName('字'.repeat(200))).length).toBe(120);
  });
});

describe('splitPath', () => {
  it('拆目录、主名、扩展名', () => {
    expect(splitPath('a/b/note.md')).toEqual({ dir: 'a/b', base: 'note', ext: '.md' });
    expect(splitPath('note.MD')).toEqual({ dir: '', base: 'note', ext: '.md' });
  });

  it('无扩展名与点开头文件', () => {
    expect(splitPath('Makefile')).toEqual({ dir: '', base: 'Makefile', ext: '' });
    expect(splitPath('.gitignore')).toEqual({ dir: '', base: '.gitignore', ext: '' });
  });
});

describe('resolveConflict', () => {
  const none = (): boolean => false;

  it('无冲突直接写', () => {
    expect(resolveConflict('a.md', 'rename', none)).toEqual({ path: 'a.md', action: 'write' });
  });

  it('skip 策略返回 skip', () => {
    expect(resolveConflict('a.md', 'skip', () => true).action).toBe('skip');
  });

  it('overwrite 策略原路径写', () => {
    expect(resolveConflict('a.md', 'overwrite', () => true)).toEqual({
      path: 'a.md',
      action: 'write',
    });
  });

  it('rename 策略加 (1)(2)', () => {
    const taken = new Set(['a.md', 'a (1).md']);
    const exists = (p: string): boolean => taken.has(p);
    expect(resolveConflict('a.md', 'rename', exists)).toEqual({
      path: 'a (2).md',
      action: 'renamed',
    });
  });

  it('rename 保留目录与扩展名', () => {
    const exists = (p: string): boolean => p === 'dir/a.tar.md';
    expect(resolveConflict('dir/a.tar.md', 'rename', exists).path).toBe('dir/a.tar (1).md');
  });
});

describe('withImportMeta', () => {
  it('没有 frontmatter 时补一段', () => {
    const out = withImportMeta('# 标题\n', 'src/a.md', 'html');
    expect(out.startsWith('---\n')).toBe(true);
    expect(out).toContain('source: src/a.md');
    // `html@2026-11-14` 符合 YAML 裸标量规则（只含字母数字与 `@./+-`），不加引号。
    expect(out).toMatch(/imported: "?html@\d{4}-\d{2}-\d{2}"?/);
    expect(out.endsWith('# 标题\n')).toBe(true);
  });

  it('已有 frontmatter 时往里加字段', () => {
    const out = withImportMeta('---\ntitle: x\n---\n\n正文\n', 'src/a.md', 'docx');
    expect(out).toContain('title: x');
    expect(out).toContain('source: src/a.md');
    // 只有一层 frontmatter
    expect(out.match(/^---$/gm)?.length).toBe(2);
  });

  it('已有同名字段不重复添加，缺失的仍然补上', () => {
    const out = withImportMeta('---\nsource: keep\n---\n正文\n', 'src/a.md', 'html');
    expect(out).toContain('source: keep');
    expect(out).not.toContain('source: src/a.md');
    // `imported` 原本没有，所以会被补上。
    expect(out).toMatch(/imported: "?html@/);
    expect(out.match(/^---$/gm)?.length).toBe(2);
  });

  it('两个字段都已存在时原样返回', () => {
    const input = '---\nsource: keep\nimported: old@2026-01-01\n---\n正文\n';
    expect(withImportMeta(input, 'src/a.md', 'html')).toBe(input);
  });

  it('CRLF 文档保持 CRLF', () => {
    const out = withImportMeta('---\r\ntitle: x\r\n---\r\n正文\r\n', 'a.md', 'html');
    expect(out).toContain('\r\n');
    expect(out).not.toMatch(/[^\r]\n/);
  });

  it('路径含特殊字符时加引号', () => {
    const out = withImportMeta('正文', 'a b/c:d.md', 'html');
    expect(out).toContain('source: "a b/c:d.md"');
  });
});

describe('suggestTargetDir', () => {
  it('按来源与日期命名', () => {
    expect(suggestTargetDir('markdown', new Date(2026, 10, 15))).toBe('导入/markdown-2026-11-15');
  });
});

describe('createDirectorySource', () => {
  it('列出目录并跳过隐藏与忽略目录', async () => {
    const root = makeSourceDir({
      'a.md': 'x',
      'sub/b.md': 'y',
      '.git/config': 'z',
      'node_modules/pkg/index.js': 'w',
    });
    const source = createDirectorySource(root);

    const rootEntries = await source.list();
    expect(rootEntries.map((entry) => entry.path).sort()).toEqual(['a.md', 'sub']);

    const subEntries = await source.list('sub');
    expect(subEntries.map((entry) => entry.path)).toEqual(['sub/b.md']);
  });

  it('拒绝越界路径', async () => {
    const root = makeSourceDir({ 'a.md': 'x' });
    const source = createDirectorySource(root);
    await expect(source.readText('../outside.md')).rejects.toThrow(/非法源路径|越界/);
  });

  it('walkSource 递归列出文件', async () => {
    const root = makeSourceDir({ 'a.md': 'x', 'sub/b.md': 'y', 'sub/deep/c.png': 'z' });
    const { files } = await walkSource(createDirectorySource(root));
    expect(files.map((file) => file.path).sort()).toEqual(['a.md', 'sub/b.md', 'sub/deep/c.png']);
  });
});

describe('markdownImporter.scan', () => {
  it('识别笔记与附件，跳过未知类型', async () => {
    const root = makeSourceDir({
      'note.md': '# 标题\n',
      'sub/deep.md': '# 深\n',
      'img/pic.png': 'png',
      'data.xyz': 'unknown',
      'empty.md': '',
    });
    const target = memoryTarget();
    const plan = await markdownImporter.scan(makeContext(root, target));

    expect(plan.items.map((item) => item.source).sort()).toEqual([
      'img/pic.png',
      'note.md',
      'sub/deep.md',
    ]);
    expect(plan.stats.notes).toBe(2);
    expect(plan.stats.attachments).toBe(1);
    expect(plan.warnings.some((w) => w.includes('data.xyz'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('empty.md'))).toBe(true);
  });

  it('scan 不写任何文件（这是最关键的性质）', async () => {
    const root = makeSourceDir({ 'a.md': '# a\n' });
    const target = memoryTarget();
    await markdownImporter.scan(makeContext(root, target));
    expect(target.texts.size).toBe(0);
    expect(target.binaries.size).toBe(0);
  });

  it('目标已存在时标记冲突', async () => {
    const root = makeSourceDir({ 'a.md': '# a\n' });
    const target = memoryTarget();
    target.texts.set('导入/x/a.md', 'existing');

    const plan = await markdownImporter.scan(makeContext(root, target));
    expect(plan.items[0]?.conflict).toBe('exists');
    expect(plan.stats.conflicts).toBe(1);
  });

  it('目标路径带 targetDir 前缀', async () => {
    const root = makeSourceDir({ 'sub/a.md': '# a\n' });
    const target = memoryTarget();
    const plan = await markdownImporter.scan(makeContext(root, target, '导入/2026'));
    expect(plan.items[0]?.targetPath).toBe('导入/2026/sub/a.md');
  });

  it('超限批次抛错', async () => {
    const root = makeSourceDir({ 'a.md': '# a\n' });
    const target = memoryTarget();
    const ctx = makeContext(root, target);

    // 用假的 source 触发文件数上限，避免真的造 10 万个文件。
    ctx.source = {
      root,
      async list() {
        return Array.from({ length: LIMITS.maxFiles + 1 }, (_, index) => ({
          path: `f${index}.md`,
          kind: 'file' as const,
          size: 1,
        }));
      },
      async readText() {
        return '';
      },
      async readBinary() {
        return new Uint8Array();
      },
    };

    await expect(markdownImporter.scan(ctx)).rejects.toThrow(/导入被拒绝/);
  });
});
