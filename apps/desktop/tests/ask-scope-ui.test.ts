/**
 * 问答范围与耗时文案的界面侧纯逻辑（AI-11/AI-12）。
 */

import { describe, expect, it } from 'vitest';

import { availableScopes, folderOf, toAskScope } from '../src/renderer/lib/ask-scope';
import { formatTimings, type TimingKey } from '../src/renderer/lib/ask-timings';

describe('folderOf', () => {
  it('取父文件夹；库根的文件返回空串', () => {
    expect(folderOf('笔记/项目/方案.md')).toBe('笔记/项目');
    expect(folderOf('笔记/方案.md')).toBe('笔记');
    expect(folderOf('方案.md')).toBe('');
  });
});

describe('availableScopes', () => {
  it('没有打开笔记：只有「整个库」', () => {
    expect(availableScopes(null)).toEqual(['vault']);
  });

  it('打开了库根的笔记：没有「文件夹」选项（库根的文件夹就是整个库）', () => {
    expect(availableScopes('方案.md')).toEqual(['vault', 'file']);
  });

  it('打开了子目录里的笔记：三种都可选', () => {
    expect(availableScopes('笔记/方案.md')).toEqual(['vault', 'folder', 'file']);
  });
});

describe('toAskScope', () => {
  it('整个库、不含代码：不发范围（主进程按「只看文档类」处理）', () => {
    expect(toAskScope('vault', '笔记/a.md', false)).toBeUndefined();
  });

  it('整个库、含代码：只发 includeCode', () => {
    expect(toAskScope('vault', null, true)).toEqual({ includeCode: true });
  });

  it('当前这篇：带上完整相对路径', () => {
    expect(toAskScope('file', '笔记/项目/方案.md', false)).toEqual({ file: '笔记/项目/方案.md' });
  });

  it('当前文件夹：带上父目录', () => {
    expect(toAskScope('folder', '笔记/项目/方案.md', false)).toEqual({ folder: '笔记/项目' });
  });

  it('选了「当前这篇」但此刻没有打开笔记：回退为整个库，不发空的 file', () => {
    expect(toAskScope('file', null, false)).toBeUndefined();
    expect(toAskScope('folder', null, false)).toBeUndefined();
  });

  it('选了「当前文件夹」但打开的是库根的笔记：回退为整个库，不发空的 folder', () => {
    expect(toAskScope('folder', '方案.md', false)).toBeUndefined();
  });

  it('范围与 includeCode 可以同时存在', () => {
    expect(toAskScope('file', 'a/b.md', true)).toEqual({ file: 'a/b.md', includeCode: true });
  });
});

describe('formatTimings', () => {
  const zh: Record<TimingKey, string> = {
    askTimingRetrieve: '本地检索 {s} 秒',
    askTimingJudge: '判定 {n} 次 {s} 秒',
    askTimingGenerate: '生成 {s} 秒',
    askTimingFirst: '首字 {s} 秒',
  };
  const t = (key: TimingKey, params: Record<string, string> = {}): string =>
    zh[key].replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? '');

  it('完整一次提问', () => {
    expect(
      formatTimings(
        { retrieveMs: 50, judgeCalls: 2, judgeMs: 3500, generateMs: 5100, firstTokenMs: 3900 },
        t,
      ),
    ).toBe('本地检索 0.1 秒 · 判定 2 次 3.5 秒 · 生成 5.1 秒 · 首字 3.9 秒');
  });

  it('只检索：没有判定、生成与首字', () => {
    expect(
      formatTimings(
        { retrieveMs: 40, judgeCalls: 0, judgeMs: 0, generateMs: null, firstTokenMs: null },
        t,
      ),
    ).toBe('本地检索 0.0 秒');
  });

  it('有生成但没有首字：不写「首字」，而不是写 0', () => {
    const text = formatTimings(
      { retrieveMs: 10, judgeCalls: 1, judgeMs: 100, generateMs: 2000, firstTokenMs: null },
      t,
    );
    expect(text).toContain('生成 2.0 秒');
    expect(text).not.toContain('首字');
  });
});
