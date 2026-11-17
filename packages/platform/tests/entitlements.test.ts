/**
 * 额度与功能判定（PLT-02）。
 *
 * 这一层是「功能开关的唯一真相」：界面 ProGate、IPC 校验、导入器可用性全读它。
 * 所以测试重点是**付费边界不能有缝**——每个 Pro 功能在 free 下都必须被拒。
 */

import { describe, expect, it } from 'vitest';

import { PLANS, can, canDeepSearch, historyLimit } from '../src/index';

describe('free 套餐的边界', () => {
  it('深度检索每天 10 次', () => {
    expect(can({ tier: 'free', deepSearchUsedToday: 0 }, 'deepSearch').allowed).toBe(true);
    expect(can({ tier: 'free', deepSearchUsedToday: 9 }, 'deepSearch').allowed).toBe(true);
    expect(can({ tier: 'free', deepSearchUsedToday: 10 }, 'deepSearch').allowed).toBe(false);
  });

  it('额度用尽时理由具体并提示升级', () => {
    const decision = can({ tier: 'free', deepSearchUsedToday: 10 }, 'deepSearch');
    // 理由要能直接展示：告诉用户「10 次/天」而不是「额度不足」。
    expect(decision.reason).toContain('10 次/天');
    expect(decision.upgrade).toBe(true);
  });

  it('Pro 功能全部拒绝', () => {
    const proOnly = ['mcpWrite', 'aiOrganize', 'exportDocx'] as const;
    for (const feature of proOnly) {
      const decision = can({ tier: 'free' }, feature);
      expect(decision.allowed, feature).toBe(false);
      expect(decision.upgrade, feature).toBe(true);
    }
  });

  it('自定义预设最多 3 个', () => {
    expect(can({ tier: 'free', customPresetCount: 2 }, 'customPreset').allowed).toBe(true);
    expect(can({ tier: 'free', customPresetCount: 3 }, 'customPreset').allowed).toBe(false);
  });

  it('导入器按白名单', () => {
    for (const importer of ['markdown', 'tnote', 'html', 'docx', 'pdf', 'web:single']) {
      expect(can({ tier: 'free' }, { importer }).allowed, importer).toBe(true);
    }
    for (const importer of ['notion', 'enex', 'yuque', 'web:batch']) {
      expect(can({ tier: 'free' }, { importer }).allowed, importer).toBe(false);
    }
  });
});

describe('pro 套餐', () => {
  it('深度检索不限次', () => {
    expect(can({ tier: 'pro', deepSearchUsedToday: 999_999 }, 'deepSearch').allowed).toBe(true);
  });

  it('所有 Pro 功能可用', () => {
    for (const feature of ['mcpWrite', 'aiOrganize', 'exportDocx'] as const) {
      expect(can({ tier: 'pro' }, feature).allowed, feature).toBe(true);
    }
  });

  it('所有导入器可用', () => {
    for (const importer of ['notion', 'enex', 'yuque', 'web:batch', 'markdown']) {
      expect(can({ tier: 'pro' }, { importer }).allowed, importer).toBe(true);
    }
  });

  it('自定义预设不限', () => {
    expect(can({ tier: 'pro', customPresetCount: 10_000 }, 'customPreset').allowed).toBe(true);
  });
});

describe('历史版本份数', () => {
  it('免费 3 份 / Pro 100 份', () => {
    expect(historyLimit('free')).toBe(3);
    expect(historyLimit('pro')).toBe(100);
  });

  it('与 PLANS 一致（避免两处写死不同值）', () => {
    expect(historyLimit('free')).toBe(PLANS.free.historyVersions);
    expect(historyLimit('pro')).toBe(PLANS.pro.historyVersions);
  });
});

describe('canDeepSearch 快捷判断', () => {
  it('与 can 结果一致', () => {
    expect(canDeepSearch('free', 5)).toBe(true);
    expect(canDeepSearch('free', 10)).toBe(false);
    expect(canDeepSearch('pro', 1000)).toBe(true);
  });
});

describe('未知功能', () => {
  it('不抛错而是拒绝（避免新增 Feature 时打挂界面）', () => {
    const decision = can({ tier: 'free' }, 'nonexistent' as never);
    expect(decision.allowed).toBe(false);
    expect(decision.upgrade).toBe(false);
  });
});
