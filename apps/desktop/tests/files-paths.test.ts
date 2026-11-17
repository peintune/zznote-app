/**
 * 文件路径工具（UI-02）。
 *
 * 这几个函数决定「新建/重命名/移动」落到的实际路径，错了就是文件写到别处，
 * 所以单独测纯函数部分；真实 IO 由 E2E 覆盖。
 */

import { describe, expect, it } from 'vitest';

import { baseName, dirName, extensionOf, joinPath } from '../src/renderer/stores/files';

describe('joinPath', () => {
  it('根目录直接返回名字', () => {
    expect(joinPath('', 'a.md')).toBe('a.md');
  });

  it('子目录拼接', () => {
    expect(joinPath('sub', 'a.md')).toBe('sub/a.md');
    expect(joinPath('a/b', 'c.md')).toBe('a/b/c.md');
  });
});

describe('dirName', () => {
  it('根目录文件返回空串', () => {
    expect(dirName('a.md')).toBe('');
  });

  it('取出父目录', () => {
    expect(dirName('sub/a.md')).toBe('sub');
    expect(dirName('a/b/c.md')).toBe('a/b');
  });
});

describe('baseName', () => {
  it('取出文件名', () => {
    expect(baseName('a.md')).toBe('a.md');
    expect(baseName('sub/a.md')).toBe('a.md');
    expect(baseName('a/b/c.md')).toBe('c.md');
  });
});

describe('extensionOf', () => {
  it('普通扩展名', () => {
    expect(extensionOf('a.md')).toBe('.md');
    expect(extensionOf('sub/a.markdown')).toBe('.markdown');
  });

  it('无扩展名返回空串', () => {
    expect(extensionOf('a')).toBe('');
    expect(extensionOf('sub/a')).toBe('');
  });

  it('点开头的隐藏文件不算扩展名', () => {
    expect(extensionOf('.gitignore')).toBe('');
  });

  it('多个点只取最后一段', () => {
    expect(extensionOf('a.b.md')).toBe('.md');
  });
});
