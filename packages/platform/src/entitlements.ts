/**
 * 额度定义与判定（PLT-02，手册 10）。
 *
 * ## 这里是「功能开关的唯一真相」
 *
 * 界面上的 ProGate、主进程的 IPC 校验、导出/导入器的可用性，全部读这一份。
 * 把这个逻辑散落到各处会出现「界面锁了但 IPC 没锁」这类绕过。
 *
 * ## Pro 的判定以**本机 Ed25519 授权**为准
 *
 * 不依赖服务端在线（离线可用），退款后由下次联网时清除授权。
 * 所以这里的 `tier` 是「输入」，由 `device-pro` 验签后给出——本模块不做验签。
 */

/** 套餐名。 */
export type Tier = 'free' | 'pro';

/** 深度检索的每日上限；`Infinity` 表示不限。 */
export type Quota = number;

/** 一个套餐的能力集。 */
export interface Plan {
  /** 深度检索每天次数。 */
  deepSearchPerDay: Quota;
  /** MCP 写工具是否可用（MCP-02）。 */
  mcpWrite: boolean;
  /** 自定义 Prompt 预设上限。 */
  customPresets: Quota;
  /** 历史版本保留份数。 */
  historyVersions: number;
  /** 可用的导入器 id；`'all'` 表示全部。 */
  importers: readonly string[] | 'all';
  /** AI 整理是否可用。 */
  aiOrganize: boolean;
  /** 导出 docx 是否可用。 */
  exportDocx: boolean;
}

/** 套餐定义（手册 10 的表格，逐项对齐）。 */
export const PLANS: Record<Tier, Plan> = {
  free: {
    deepSearchPerDay: 10,
    mcpWrite: false,
    customPresets: 3,
    historyVersions: 3,
    importers: ['markdown', 'tnote', 'html', 'docx', 'pdf', 'web:single'],
    aiOrganize: false,
    exportDocx: false,
  },
  pro: {
    deepSearchPerDay: Infinity,
    mcpWrite: true,
    customPresets: Infinity,
    historyVersions: 100,
    importers: 'all',
    aiOrganize: true,
    exportDocx: true,
  },
};

/** 需要额度判定的功能名。 */
export type Feature =
  'deepSearch' | 'mcpWrite' | 'customPreset' | 'aiOrganize' | 'exportDocx' | { importer: string };

/** 判定上下文。 */
export interface EntitlementState {
  tier: Tier;
  /** 今天已用的深度检索次数（由调用方维护，按本地日期重置）。 */
  deepSearchUsedToday?: number;
  /** 当前自定义预设数量（`customPreset` 判定要它）。 */
  customPresetCount?: number;
}

/** 判定结果。 */
export interface Decision {
  allowed: boolean;
  /** 不允许时给用户看的话（界面直接展示，不需要再拼）。 */
  reason?: string;
  /** 是否需要展示 Pro 引导。 */
  upgrade: boolean;
}

/** 判定某个功能在当前状态下能不能用。 */
export function can(state: EntitlementState, feature: Feature): Decision {
  const plan = PLANS[state.tier];

  // 导入器：按 id 判断。`web:single` 表示单篇剪藏（免费），批量不在列表里。
  if (typeof feature === 'object') {
    const id = feature.importer;
    if (plan.importers === 'all') return allow();
    if (plan.importers.includes(id)) return allow();
    return deny(`「${id}」导入需要 Pro`, true);
  }

  switch (feature) {
    case 'deepSearch': {
      if (plan.deepSearchPerDay === Infinity) return allow();
      const used = state.deepSearchUsedToday ?? 0;
      if (used < plan.deepSearchPerDay) return allow();
      // 免费额度用尽：这是最常见的付费触发点，理由要具体（「今天已用 10 次」）。
      return deny(`今天的深度检索已用完（${plan.deepSearchPerDay} 次/天）`, true);
    }
    case 'mcpWrite':
      return plan.mcpWrite ? allow() : deny('MCP 写入需要 Pro', true);
    case 'customPreset': {
      if (plan.customPresets === Infinity) return allow();
      const count = state.customPresetCount ?? 0;
      if (count < plan.customPresets) return allow();
      return deny(`免费版最多保存 ${plan.customPresets} 个自定义预设`, true);
    }
    case 'aiOrganize':
      return plan.aiOrganize ? allow() : deny('AI 整理需要 Pro', true);
    case 'exportDocx':
      return plan.exportDocx ? allow() : deny('导出 Word 需要 Pro', true);
    default: {
      // 穷尽性检查：新增 Feature 时这里会编译报错。
      const exhaustive: never = feature;
      return deny(`未知功能：${String(exhaustive)}`, false);
    }
  }
}

/** 历史版本份数（不是「能不能用」，而是「留几份」）。 */
export function historyLimit(tier: Tier): number {
  return PLANS[tier].historyVersions;
}

/**
 * 今日深度检索是否还能用（不产生 decision 的轻量判断）。
 *
 * `usedToday` 由调用方按**本地日期**统计——用 UTC 会让晚上 8 点后
 * 时区偏移的用户看到额度提前重置。
 */
export function canDeepSearch(tier: Tier, usedToday: number): boolean {
  return can({ tier, deepSearchUsedToday: usedToday }, 'deepSearch').allowed;
}

function allow(): Decision {
  return { allowed: true, upgrade: false };
}

function deny(reason: string, upgrade: boolean): Decision {
  return { allowed: false, reason, upgrade };
}
