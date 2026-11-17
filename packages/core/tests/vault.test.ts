import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createVaultTrashFn, Vault } from '../src/vault';

let work: string;
let root: string;
let vault: Vault;

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'zz-vault-'));
  root = path.join(work, 'vault');
  mkdirSync(root);
  vault = new Vault(root, { trashFn: createVaultTrashFn(root) });
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('Vault 读写', () => {
  it('新建、读取并解析 frontmatter / 双链 / 标签', async () => {
    const first = await vault.write('note.md', '---\ntags: [ai]\n---\n[[另一篇]] #读书\n', {
      expected: null,
    });
    expect(first.hash).toHaveLength(64);
    const read = await vault.read('note.md');
    expect(read.content).toContain('[[另一篇]]');
    expect(read.links[0]?.target).toBe('另一篇');
    expect(read.tags.map((tag) => tag.tag)).toContain('读书');
    expect(read.tags.map((tag) => tag.tag)).toContain('ai');
    expect(read.version.hash).toBe(first.hash);
  });

  it('磁盘已有文件时，未带 expected 的写入被拒绝（不静默覆盖）', async () => {
    writeFileSync(path.join(root, 'note.md'), 'user data');
    await expect(vault.write('note.md', 'mine')).rejects.toMatchObject({
      code: 'ZZ_ALREADY_EXISTS',
    });
    expect(readFileSync(path.join(root, 'note.md'), 'utf8')).toBe('user data');
  });

  it('读取不存在的文件返回 ZZ_FILE_NOT_FOUND', async () => {
    await expect(vault.read('missing.md')).rejects.toMatchObject({ code: 'ZZ_FILE_NOT_FOUND' });
  });

  it('保持原文件的 CRLF 换行风格', async () => {
    const original = '# 标题\r\n正文\r\n';
    writeFileSync(path.join(root, 'crlf.md'), original);
    const current = await vault.read('crlf.md');
    await vault.write('crlf.md', '# 标题\n正文\n', { expected: current.version });
    expect(readFileSync(path.join(root, 'crlf.md'), 'utf8')).toBe(original);
  });
});

describe('验收 2：外部修改后保存提示冲突', () => {
  it('内容被外部改写时返回 ZZ_EXTERNAL_CONFLICT，且绝不覆盖', async () => {
    const version = await vault.write('note.md', '# original', { expected: null });
    writeFileSync(path.join(root, 'note.md'), '# changed outside');

    await expect(vault.write('note.md', '# mine', { expected: version })).rejects.toMatchObject({
      code: 'ZZ_EXTERNAL_CONFLICT',
    });
    expect(readFileSync(path.join(root, 'note.md'), 'utf8')).toBe('# changed outside');

    // 用户在冲突对话框选「覆盖」后才允许写入。
    const saved = await vault.write('note.md', '# mine', { expected: version, force: true });
    expect(saved.hash).not.toBe(version.hash);
    expect(readFileSync(path.join(root, 'note.md'), 'utf8')).toBe('# mine');
  });

  it('文件被外部删除时返回 ZZ_FILE_NOT_FOUND', async () => {
    const version = await vault.write('note.md', '# original', { expected: null });
    rmSync(path.join(root, 'note.md'));
    await expect(vault.write('note.md', '# mine', { expected: version })).rejects.toMatchObject({
      code: 'ZZ_FILE_NOT_FOUND',
    });
  });

  it('内容未变（仅 mtime 抖动）不算冲突', async () => {
    const version = await vault.write('note.md', '# same', { expected: null });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const saved = await vault.write('note.md', '# same', { expected: version });
    expect(saved.hash).toBe(version.hash);
  });
});

describe('移动、回收站与目录', () => {
  it('移动文件并保护已存在的目标', async () => {
    await vault.mkdir('folder');
    await vault.write('a.md', 'a', { expected: null });
    await vault.write('b.md', 'b', { expected: null });
    await expect(vault.move('a.md', 'b.md')).rejects.toMatchObject({ code: 'ZZ_ALREADY_EXISTS' });
    const moved = await vault.move('a.md', 'folder/a.md');
    expect(moved).toEqual({ from: 'a.md', to: 'folder/a.md' });
    expect(existsSync(path.join(root, 'folder', 'a.md'))).toBe(true);
    expect(existsSync(path.join(root, 'a.md'))).toBe(false);
  });

  it('删除走注入的回收站实现，不永久消失', async () => {
    await vault.write('a.md', 'a', { expected: null });
    await vault.deleteToTrash('a.md');
    expect(existsSync(path.join(root, 'a.md'))).toBe(false);
    const trashed = readdirSync(path.join(root, '.zznote', 'trash'));
    expect(trashed).toHaveLength(1);
    expect(readFileSync(path.join(root, '.zznote', 'trash', trashed[0] ?? ''), 'utf8')).toBe('a');
  });

  it('未注入回收站实现时拒绝删除，而不是 rm', async () => {
    const bare = new Vault(root);
    await bare.write('a.md', 'a', { expected: null });
    await expect(bare.deleteToTrash('a.md')).rejects.toMatchObject({
      code: 'ZZ_TRASH_UNAVAILABLE',
    });
    expect(existsSync(path.join(root, 'a.md'))).toBe(true);
  });

  it('list 排除 .zznote 等点开头目录', async () => {
    await vault.write('a.md', 'a', { expected: null });
    await vault.mkdir('folder');
    await vault.mkdir('.zznote');
    const entries = await vault.list();
    expect(entries.map((entry) => entry.path)).toEqual(['a.md', 'folder']);
    expect(entries[1]?.kind).toBe('directory');
  });

  it('readBinary 读回图片字节', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    await vault.writeBinary('img/a.png', bytes);

    const read = await vault.readBinary('img/a.png');
    expect(Array.from(read)).toEqual(Array.from(bytes));
  });

  it('readBinary 对不存在的文件报 FILE_NOT_FOUND', async () => {
    await expect(vault.readBinary('missing.png')).rejects.toMatchObject({
      code: 'ZZ_FILE_NOT_FOUND',
    });
  });

  it('write 自动创建父目录（与 writeBinary 行为一致）', async () => {
    // 这是 IMP-01 E2E 抓到的 bug：两个写接口一个建目录一个不建，调用方必须记住。
    await vault.write('deep/nested/dir/a.md', '# a', { expected: null });
    expect(existsSync(path.join(root, 'deep/nested/dir/a.md'))).toBe(true);
  });

  it('previewRename 找出受影响的引用', async () => {
    await vault.write('目标.md', '# 目标\n', { expected: null });
    await vault.write('引用.md', '见 [[目标]] 与 [[目标|别名]]\n', { expected: null });

    const edits = await vault.previewRename('目标.md', '新名.md');
    expect(edits).toHaveLength(1);
    expect(edits[0]?.path).toBe('引用.md');
    expect(edits[0]?.count).toBe(2);
  });

  it('previewRename 跳过隐藏目录与 node_modules', async () => {
    await vault.write('目标.md', '# 目标\n', { expected: null });
    await vault.write('.zznote/hidden.md', '[[目标]]\n', { expected: null });
    await vault.write('node_modules/pkg/readme.md', '[[目标]]\n', { expected: null });

    const edits = await vault.previewRename('目标.md', '新名.md');
    expect(edits).toHaveLength(0);
  });

  it('renameWithReferences 先改引用再改名', async () => {
    await vault.write('目标.md', '# 目标\n', { expected: null });
    await vault.write('引用.md', '见 [[目标]]\n', { expected: null });

    const result = await vault.renameWithReferences('目标.md', '改名后.md');
    expect(result.moved).toEqual({ from: '目标.md', to: '改名后.md' });

    // 引用已更新
    const { content } = await vault.read('引用.md');
    expect(content).toContain('[[改名后]]');
    // 旧文件没了、新文件在
    expect(existsSync(path.join(root, '目标.md'))).toBe(false);
    expect(existsSync(path.join(root, '改名后.md'))).toBe(true);
  });

  it('没有引用时 renameWithReferences 只改名', async () => {
    await vault.write('孤立.md', '# 孤立\n', { expected: null });
    const result = await vault.renameWithReferences('孤立.md', '新名.md');
    expect(result.edits).toHaveLength(0);
    expect(existsSync(path.join(root, '新名.md'))).toBe(true);
  });

  it('collectMarkdown 跳过读不到的文件（不阻断整个重命名）', async () => {
    await vault.write('a.md', '# a\n', { expected: null });
    await vault.write('b.md', '[[a]]\n', { expected: null });

    // 让 read 对某个文件抛错：模拟权限问题。
    const original = vault.read.bind(vault);
    let calls = 0;
    vault.read = async (relPath: string) => {
      calls += 1;
      if (relPath === 'a.md') throw new Error('模拟权限错误');
      return original(relPath);
    };

    const edits = await vault.previewRename('b.md', 'b2.md');
    expect(calls).toBeGreaterThan(0);
    // a.md 读不到被跳过，b.md 自身被扫到但里面没有指向 b.md 的引用
    expect(Array.isArray(edits)).toBe(true);
  });
});
