/**
 * 语法高亮的语言判断（UI-04 / UI-05）。
 *
 * 覆盖两类容易出错的地方：
 * 1. 别名与不认识的扩展名（不能抛异常、不能误标成别的语言）；
 * 2. 无扩展名脚本靠 shebang 识别（`bin/deploy` 没有扩展名）。
 */

import { describe, expect, it } from 'vitest';

import {
  detectLanguage,
  languageFromShebang,
  resolveLanguage,
} from '../src/renderer/lib/highlight';

describe('resolveLanguage：别名与未知', () => {
  it('常见别名归一', () => {
    expect(resolveLanguage('js')).toBe('javascript');
    expect(resolveLanguage('ts')).toBe('typescript');
    expect(resolveLanguage('py')).toBe('python');
    expect(resolveLanguage('yml')).toBe('yaml');
    expect(resolveLanguage('sh')).toBe('bash');
  });

  it('大小写不敏感、去空白', () => {
    expect(resolveLanguage('  JS  ')).toBe('javascript');
    expect(resolveLanguage('Python')).toBe('python');
  });

  it('不认识的返回 undefined（→ 纯文本，不高亮）', () => {
    expect(resolveLanguage('brainfuck9000')).toBeUndefined();
    expect(resolveLanguage('')).toBeUndefined();
    expect(resolveLanguage(undefined)).toBeUndefined();
  });
});

describe('languageFromShebang', () => {
  it('env 形式', () => {
    expect(languageFromShebang('#!/usr/bin/env python3\nprint(1)')).toBe('python');
    // `common` 语言集里没有 node，靠别名映射到 javascript
    expect(languageFromShebang('#!/usr/bin/env node\nconsole.log(1)')).toBe('javascript');
    expect(languageFromShebang('#!/usr/bin/env bash\nls')).toBe('bash');
  });

  it('绝对路径形式', () => {
    expect(languageFromShebang('#!/bin/sh\nls')).toBe('bash');
    expect(languageFromShebang('#!/usr/bin/python3.11\nprint(1)')).toBe('python');
  });

  it('env -S 带参数', () => {
    expect(languageFromShebang('#!/usr/bin/env -S python3 -u\nprint(1)')).toBe('python');
  });

  it('没有 shebang 返回 undefined', () => {
    expect(languageFromShebang('print(1)')).toBeUndefined();
    expect(languageFromShebang('')).toBeUndefined();
  });

  it('CRLF 与 BOM 也能识别', () => {
    expect(languageFromShebang('\uFEFF#!/usr/bin/env python3\r\nprint(1)')).toBe('python');
  });

  it('未知解释器返回 undefined', () => {
    expect(languageFromShebang('#!/usr/bin/awk -f\n{}')).toBeUndefined();
  });
});

describe('detectLanguage：扩展名优先', () => {
  it('有扩展名时按扩展名', () => {
    expect(detectLanguage('a.ts', '#!/usr/bin/env python3')).toBe('typescript');
    expect(detectLanguage('a.py', '')).toBe('python');
  });

  it('钩子/脚本无扩展名时看 shebang', () => {
    expect(detectLanguage('bin/deploy', '#!/usr/bin/env python3\nprint(1)')).toBe('python');
    expect(detectLanguage('hooks/pre-commit', '#!/bin/bash\necho hi')).toBe('bash');
  });

  it('两者都没有返回 undefined', () => {
    expect(detectLanguage('README', '普通文本')).toBeUndefined();
    expect(detectLanguage('notes.txt.unknown', 'x')).toBeUndefined();
  });
});
