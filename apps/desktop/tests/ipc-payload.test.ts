/**
 * IPC 传参清洗（UI-04）。
 *
 * 起因是一个真实故障：保存笔记报 `An object could not be cloned.`
 * 根因是 Vue 的 `ref` 把对象包成 Proxy，结构化克隆复制不了 Proxy。
 *
 * 这个测试的价值不在「函数实现对」，而在于**钉住这个约束**：
 * 以后有人把 `plainVersion` 改成直接传对象，这里的断言会立刻失败。
 */

import { describe, expect, it } from 'vitest';

import { cloneable, plainVersion } from '../src/renderer/lib/ipc-payload';

describe('plainVersion', () => {
  it('Proxy 对象被解包成普通对象', () => {
    const source = new Proxy({ hash: 'a'.repeat(64), mtimeMs: 1, size: 2 }, {});
    const out = plainVersion(source);
    expect(out).toEqual({ hash: 'a'.repeat(64), mtimeMs: 1, size: 2 });
    // 关键断言：解包后的对象不再带 Proxy 的 get trap。
    // structuredClone 是 Electron IPC 实际走的路径，能用它验证「可克隆」。
    expect(() => structuredClone(out)).not.toThrow();
  });

  it('原始对象也能被结构化克隆', () => {
    const source = new Proxy({ hash: 'b'.repeat(64), mtimeMs: 2, size: 3 }, {});
    expect(() => structuredClone(source)).toThrow();
    expect(() => structuredClone(plainVersion(source))).not.toThrow();
  });

  it('null / undefined 归一成 null（新建文件时 expected 传 null）', () => {
    expect(plainVersion(null)).toBeNull();
    expect(plainVersion(undefined)).toBeNull();
  });

  it('只保留三个字段，不夹带额外属性', () => {
    const source = new Proxy(
      { hash: 'c'.repeat(64), mtimeMs: 3, size: 4, extra: 'should be dropped' },
      {},
    );
    expect(plainVersion(source)).toEqual({ hash: 'c'.repeat(64), mtimeMs: 3, size: 4 });
  });
});

describe('cloneable', () => {
  it('把 Proxy 摊平', () => {
    const source = new Proxy({ a: 1, b: 'x' }, {});
    expect(() => structuredClone(source)).toThrow();
    expect(() => structuredClone(cloneable(source))).not.toThrow();
    expect(cloneable(source)).toEqual({ a: 1, b: 'x' });
  });

  it('null 原样返回 null', () => {
    expect(cloneable(null)).toBeNull();
    expect(cloneable(undefined)).toBeNull();
  });
});
