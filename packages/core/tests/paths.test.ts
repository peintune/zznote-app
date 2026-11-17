import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { normalizeRelative, resolveInVault } from '../src/paths';

let work: string;
let vault: string;
let outside: string;

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'zz-paths-'));
  vault = path.join(work, 'vault');
  outside = path.join(work, 'outside');
  mkdirSync(vault);
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'secret.txt'), 'secret');
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('normalizeRelative', () => {
  it('规范化 ./ 与空路径，保留中文与子目录', () => {
    expect(normalizeRelative('./笔记/a.md')).toBe('笔记/a.md');
    expect(normalizeRelative('')).toBe('');
    expect(normalizeRelative('a//b/c.md')).toBe('a/b/c.md');
  });

  it('内部出现 .. 段也拒绝，不给编码绕过留口子', () => {
    expect(() => normalizeRelative('a/b/../c.md')).toThrowError(
      expect.objectContaining({ code: 'ZZ_PATH_OUTSIDE_VAULT' }),
    );
  });

  it.each(['../outside.txt', 'a/../../x', '/etc/passwd', 'C:/Windows', 'a\\b.md', 'a\0b'])(
    '拒绝不安全的相对路径 %j',
    (input) => {
      expect(() => normalizeRelative(input)).toThrowError(
        expect.objectContaining({ code: 'ZZ_PATH_OUTSIDE_VAULT' }),
      );
    },
  );
});

describe('resolveInVault 验收 1：路径穿越与符号链接逃逸', () => {
  it('合法路径返回绝对路径与 / 分隔的相对路径', async () => {
    const resolved = await resolveInVault(vault, 'notes/a.md');
    expect(resolved.absolute).toBe(path.join(vault, 'notes/a.md'));
    expect(resolved.relative).toBe('notes/a.md');
    expect(resolved.exists).toBe(false);
  });

  it('笔记库根目录本身可解析', async () => {
    const resolved = await resolveInVault(vault, '');
    expect(resolved.absolute).toBe(vault);
    expect(resolved.exists).toBe(true);
  });

  it.each(['../outside/secret.txt', 'notes/../../secret.txt', '/etc/passwd'])(
    '拒绝 .. 穿越与绝对路径 %s',
    async (relPath) => {
      await expect(resolveInVault(vault, relPath)).rejects.toMatchObject({
        code: 'ZZ_PATH_OUTSIDE_VAULT',
      });
    },
  );

  it('拒绝指向笔记库外的符号链接文件', async () => {
    symlinkSync(path.join(outside, 'secret.txt'), path.join(vault, 'link.md'));
    await expect(resolveInVault(vault, 'link.md')).rejects.toMatchObject({
      code: 'ZZ_PATH_OUTSIDE_VAULT',
    });
  });

  it('拒绝经符号链接目录新建文件（目标不存在时也要检查祖先）', async () => {
    symlinkSync(outside, path.join(vault, 'escape'), 'dir');
    await expect(resolveInVault(vault, 'escape/new.md')).rejects.toMatchObject({
      code: 'ZZ_PATH_OUTSIDE_VAULT',
    });
  });

  it('允许笔记库内部的符号链接', async () => {
    writeFileSync(path.join(vault, 'a.md'), 'hello');
    symlinkSync(path.join(vault, 'a.md'), path.join(vault, 'b.md'));
    const resolved = await resolveInVault(vault, 'b.md');
    expect(resolved.exists).toBe(true);
    expect(resolved.absolute).toBe(path.join(vault, 'b.md'));
  });

  it('根目录不存在时返回 ZZ_VAULT_NOT_FOUND', async () => {
    await expect(resolveInVault(path.join(work, 'missing'), 'a.md')).rejects.toMatchObject({
      code: 'ZZ_VAULT_NOT_FOUND',
    });
  });
});
