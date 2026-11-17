/**
 * dirty 归属判断（UI-07）。
 *
 * 这个逻辑对应一个真实的竞态 bug：切笔记时把旧笔记的脏标记记到了新笔记上。
 * 表现不夸张但很烦人——切到一篇从没改过的笔记，标签上挂着未保存圆点，
 * 然后再点别的笔记就莫名弹「有未保存改动」。
 */

import { describe, expect, it } from 'vitest';

import { dirtyAfterLoad, shouldWriteDirty } from '../src/renderer/lib/dirty-owner';

describe('shouldWriteDirty：三个条件', () => {
  it('正常编辑（路径与 owner 一致、不在加载）→ 写', () => {
    expect(shouldWriteDirty({ activePath: 'a.md', owner: 'a.md', loading: false })).toBe(true);
  });

  it('没有激活路径 → 不写', () => {
    expect(shouldWriteDirty({ activePath: null, owner: 'a.md', loading: false })).toBe(false);
  });

  it('加载中 → 不写（dirty 是上一篇的残留值）', () => {
    expect(shouldWriteDirty({ activePath: 'b.md', owner: 'b.md', loading: true })).toBe(false);
  });

  it('路径与 owner 不一致 → 不写（切换瞬间）', () => {
    // 已切到 b，但编辑器内容还属于 a —— 这次 dirty 变化属于 a，
    // 不能记到 b 头上。这正是原 bug。
    expect(shouldWriteDirty({ activePath: 'b.md', owner: 'a.md', loading: false })).toBe(false);
  });

  it('owner 为空 → 不写', () => {
    expect(shouldWriteDirty({ activePath: 'a.md', owner: null, loading: false })).toBe(false);
  });
});

describe('dirtyAfterLoad', () => {
  it('加载完成后内容与原文一致 → 不脏', () => {
    expect(dirtyAfterLoad(true)).toBe(false);
  });

  it('内容与原文不同 → 脏', () => {
    expect(dirtyAfterLoad(false)).toBe(true);
  });
});
