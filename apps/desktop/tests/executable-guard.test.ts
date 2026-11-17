/**
 * 「用系统应用打开」的安全判定（UI-03）。
 *
 * 这是 renderer 唯一能把路径交给 shell 的通道，所以判定本身要能单测，
 * 不能只靠一次手工点选验证。
 */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { hasExecutableSuffix, isExecutable } from '../src/main/executable-guard';

const work = mkdtempSync(path.join(os.tmpdir(), 'zz-exec-guard-'));

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('可执行后缀判定', () => {
  it('常见脚本与安装包都算可执行', () => {
    for (const name of ['a.sh', 'b.EXE', 'c.command', 'd.pkg', 'e.desktop', 'f.msi']) {
      expect(hasExecutableSuffix(name), name).toBe(true);
    }
  });

  it('文档与图片不算', () => {
    for (const name of ['a.md', 'b.png', 'c.pdf', 'd.docx', 'e']) {
      expect(hasExecutableSuffix(name), name).toBe(false);
    }
  });

  it('只看文件名部分，不看目录名', () => {
    // 「my.app」在父目录里不应让 a.md 变成可执行
    expect(hasExecutableSuffix('/tmp/my.app/a.md')).toBe(false);
    expect(hasExecutableSuffix('/tmp/a.app/inner')).toBe(false);
  });
});

describe('isExecutable 结合文件系统', () => {
  it('普通文本文件不可执行', async () => {
    const file = path.join(work, 'note.md');
    writeFileSync(file, '# hi\n');
    expect(await isExecutable(file)).toBe(false);
  });

  it('有执行位的无后缀文件也算可执行（下载来的二进制）', async () => {
    const file = path.join(work, 'tool');
    writeFileSync(file, 'binary-ish');
    chmodSync(file, 0o755);
    expect(await isExecutable(file)).toBe(true);
  });

  it('目录不算可执行（避免把文件夹当程序跑）', async () => {
    // .app 后缀先命中，换个不带后缀的目录验证执行位分支
    const plain = path.join(work, 'dir');
    const app = path.join(work, 'sub.app');
    mkdirSync(plain, { recursive: true });
    mkdirSync(app, { recursive: true });
    expect(await isExecutable(plain)).toBe(false);
    // .app 目录仍然要拦（macOS 的应用包本身就是目录）
    expect(await isExecutable(app)).toBe(true);
  });

  it('不存在的路径不抛异常', async () => {
    expect(await isExecutable(path.join(work, 'missing.sh'))).toBe(true);
    expect(await isExecutable(path.join(work, 'missing.md'))).toBe(false);
  });
});
