/** 补充边界分支：保证 core 的分支覆盖率不低于手册 02 的 80% 门槛。 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { cleanupTempFiles } from '../src/atomic-write';
import { hashContent, isUnchanged, readFileVersion } from '../src/file-version';
import { parseLinks, parseTags } from '../src/links';
import { isErrno, resolveInVault } from '../src/paths';
import { VaultRegistry } from '../src/registry';
import { createVaultTrashFn, Vault, preserveLineEndings } from '../src/vault';
import { isIgnored, watchVault } from '../src/watcher';

let work: string;
let root: string;

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'zz-edge-'));
  root = path.join(work, 'vault');
  mkdirSync(root);
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('file-version', () => {
  it('hashContent 对空内容与二进制一致可复现', () => {
    expect(hashContent('')).toBe(hashContent(new Uint8Array()));
    expect(hashContent('a')).not.toBe(hashContent('b'));
  });

  it('readFileVersion 对不存在返回 null，对目录抛出非 ENOENT 错误', async () => {
    expect(await readFileVersion(path.join(root, 'missing'))).toBeNull();
    await expect(readFileVersion(root)).rejects.toThrow();
  });

  it('isUnchanged 处理 null 组合', () => {
    const version = { hash: 'x', mtimeMs: 1, size: 1 };
    expect(isUnchanged(null, null)).toBe(true);
    expect(isUnchanged(version, null)).toBe(false);
    expect(isUnchanged(null, version)).toBe(false);
    expect(isUnchanged(version, { ...version, mtimeMs: 999 })).toBe(true);
    expect(isUnchanged(version, { ...version, hash: 'y' })).toBe(false);
  });
});

describe('paths / atomic-write 边界', () => {
  it('isErrno 对非对象错误返回 false', () => {
    expect(isErrno('ENOENT', 'ENOENT')).toBe(false);
    expect(isErrno(null, 'ENOENT')).toBe(false);
    expect(isErrno({ code: 'ENOENT' }, 'ENOENT')).toBe(true);
  });

  it('笔记库根是文件时返回 ZZ_VAULT_NOT_FOUND', async () => {
    const file = path.join(work, 'file.txt');
    writeFileSync(file, 'x');
    await expect(resolveInVault(file, 'a.md')).rejects.toMatchObject({
      code: 'ZZ_VAULT_NOT_FOUND',
    });
  });

  it('cleanupTempFiles 对不存在的目录返回 0', async () => {
    expect(await cleanupTempFiles(path.join(work, 'missing'))).toBe(0);
  });
});

describe('links 边界', () => {
  it('~~~ 围栏、未闭合围栏与空目标', () => {
    expect(parseLinks('~~~\n[[块]]\n~~~\n')).toEqual([]);
    expect(parseLinks('```\n[[未闭合]]\n')).toEqual([]);
    expect(parseLinks('[[]] 和 [[|别名]]')).toEqual([]);
  });

  it('标签边界：行首、括号后、空 frontmatter 标签', () => {
    expect(parseTags('#开头').map((tag) => tag.tag)).toEqual(['开头']);
    expect(parseTags('(#括号)').map((tag) => tag.tag)).toEqual(['括号']);
    expect(parseTags('', [])).toEqual([]);
  });
});

describe('registry 边界', () => {
  it('create 同一目录不会重复登记', async () => {
    const registry = new VaultRegistry();
    const first = await registry.create(root);
    const again = await registry.create(root);
    expect(again.id).toBe(first.id);
    expect(registry.list()).toHaveLength(1);
  });

  it('close / use 不存在的 id 返回 ZZ_VAULT_NOT_FOUND', () => {
    const registry = new VaultRegistry();
    expect(() => registry.close('nope')).toThrowError(
      expect.objectContaining({ code: 'ZZ_VAULT_NOT_FOUND' }),
    );
    expect(() => registry.use('nope')).toThrowError(
      expect.objectContaining({ code: 'ZZ_VAULT_NOT_FOUND' }),
    );
  });

  it('open 传入文件路径返回 ZZ_VAULT_NOT_FOUND', async () => {
    const file = path.join(work, 'file.txt');
    writeFileSync(file, 'x');
    await expect(new VaultRegistry().open(file)).rejects.toMatchObject({
      code: 'ZZ_VAULT_NOT_FOUND',
    });
  });

  it('restore 的 activeId 无效时回退到第一个可用笔记库', async () => {
    const registry = new VaultRegistry();
    const state = await registry.create(root);
    const restored = await VaultRegistry.restore({ ...registry.toState(), activeId: 'gone' });
    expect(restored.activeRoot()).toBe(state.root);
    expect(await VaultRegistry.restore({ vaults: [], activeId: null })).toBeInstanceOf(
      VaultRegistry,
    );
  });
});

describe('vault 边界', () => {
  it('preserveLineEndings 对 LF 原文原样返回', () => {
    expect(preserveLineEndings('a\nb', 'c\nd')).toBe('c\nd');
    expect(preserveLineEndings('a\r\nb', 'c\r\nd')).toBe('c\r\nd');
  });

  it('preserveNewline:false 时按传入内容写入', async () => {
    const vault = new Vault(root, { trashFn: createVaultTrashFn(root) });
    writeFileSync(path.join(root, 'a.md'), 'a\r\nb\r\n');
    const current = await vault.read('a.md');
    await vault.write('a.md', 'x\ny\n', {
      expected: current.version,
      preserveNewline: false,
    });
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(path.join(root, 'a.md'), 'utf8')).toBe('x\ny\n');
  });

  it('expected:null 但外部已创建同名文件时拒绝', async () => {
    const vault = new Vault(root, { trashFn: createVaultTrashFn(root) });
    writeFileSync(path.join(root, 'a.md'), 'user');
    await expect(vault.write('a.md', 'mine', { expected: null })).rejects.toMatchObject({
      code: 'ZZ_ALREADY_EXISTS',
    });
  });

  it('读取目录、删除不存在的文件都返回 ZZ_FILE_NOT_FOUND', async () => {
    const vault = new Vault(root, { trashFn: createVaultTrashFn(root) });
    await vault.mkdir('folder');
    await expect(vault.read('folder')).rejects.toMatchObject({ code: 'ZZ_FILE_NOT_FOUND' });
    await expect(vault.deleteToTrash('missing.md')).rejects.toMatchObject({
      code: 'ZZ_FILE_NOT_FOUND',
    });
  });
});

describe('watcher 边界', () => {
  it('笔记库外的路径不交给忽略规则处理', () => {
    expect(isIgnored(root, path.join(work, 'outside', 'a.md'))).toBe(false);
  });

  it('ready 可重复调用，close 会清掉未投递的事件', async () => {
    const changes: string[] = [];
    const watcher = watchVault(root, (batch) => changes.push(...batch.map((c) => c.relative)), {
      debounceMs: 1000,
    });
    await watcher.ready();
    await watcher.ready();
    writeFileSync(path.join(root, 'a.md'), 'a');
    await watcher.close();
    expect(changes).toEqual([]);
  });
});
