/**
 * 会话恢复的存取（UI-06）。
 *
 * 这几条断言守的是「坏数据不能让应用起不来」：
 * localStorage 是用户可编辑、可被旧版本写坏的，解析失败必须静默退回空会话。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { clearSession, loadSession, saveSession } from '../src/renderer/lib/session';

/** 最小 localStorage 替身（vitest 的 node 环境没有它）。 */
function installStorage(): void {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  });
}

beforeEach(() => {
  installStorage();
});

describe('会话读写', () => {
  it('写入后能读回同样的标签与激活项', () => {
    saveSession('v1', ['a.md', 'b.md'], 'b.md');
    expect(loadSession('v1')).toEqual({ tabs: ['a.md', 'b.md'], active: 'b.md' });
  });

  it('不同笔记库互不影响', () => {
    saveSession('v1', ['a.md'], 'a.md');
    saveSession('v2', ['b.md'], 'b.md');
    expect(loadSession('v1').tabs).toEqual(['a.md']);
    expect(loadSession('v2').tabs).toEqual(['b.md']);
  });

  it('没记录过的库返回空会话', () => {
    expect(loadSession('nope')).toEqual({ tabs: [], active: null });
  });

  it('激活项不在标签列表里时退回第一个', () => {
    saveSession('v1', ['a.md', 'b.md'], 'a.md');
    // 模拟激活项被外部改成不存在的路径
    localStorage.setItem(
      'zznote.session',
      JSON.stringify({ byVault: { v1: { tabs: ['a.md', 'b.md'], active: 'gone.md' } } }),
    );
    expect(loadSession('v1').active).toBe('a.md');
  });

  it('标签为空时激活项为 null', () => {
    saveSession('v1', [], null);
    expect(loadSession('v1')).toEqual({ tabs: [], active: null });
  });

  it('上限 20 个标签（防止 localStorage 无限增长）', () => {
    const many = Array.from({ length: 30 }, (_, i) => `n${i}.md`);
    saveSession('v1', many, many[0]!);
    expect(loadSession('v1').tabs).toHaveLength(20);
  });
});

describe('坏数据容错', () => {
  it('JSON 语法错误当作空会话，不抛异常', () => {
    localStorage.setItem('zznote.session', '{ 不是 json');
    expect(() => loadSession('v1')).not.toThrow();
    expect(loadSession('v1')).toEqual({ tabs: [], active: null });
  });

  it('结构不对（缺 byVault）当作空会话', () => {
    localStorage.setItem('zznote.session', '{"foo":1}');
    expect(loadSession('v1')).toEqual({ tabs: [], active: null });
  });

  it('tabs 里混入非字符串时被过滤掉', () => {
    localStorage.setItem(
      'zznote.session',
      JSON.stringify({ byVault: { v1: { tabs: ['a.md', 42, null, 'b.md'], active: 'a.md' } } }),
    );
    expect(loadSession('v1').tabs).toEqual(['a.md', 'b.md']);
  });
});

describe('clearSession', () => {
  it('只清掉指定库', () => {
    saveSession('v1', ['a.md'], 'a.md');
    saveSession('v2', ['b.md'], 'b.md');
    clearSession('v1');
    expect(loadSession('v1').tabs).toEqual([]);
    expect(loadSession('v2').tabs).toEqual(['b.md']);
  });
});
