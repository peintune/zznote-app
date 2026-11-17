/**
 * 会话恢复（UI-06）。
 *
 * 之前一致的行为是：重启应用 / 刷新页面后，**所有标签页和当前笔记都丢失**，
 * 只剩一个空的「选择一篇笔记开始」。对笔记应用来说这是明显的体验缺失——
 * 用户每次启动都要重新点一遍文件。
 *
 * 这里只持久化**界面状态**（打开了哪些路径、当前在哪篇），不碰文件内容：
 * - 内容是文件系统的事实，缓存下来就变成两份真相；
 * - 路径失效（被删/改名）时直接跳过，不需要额外的失效处理。
 *
 * 存在 localStorage 而不是主进程：这是纯界面状态，与「设置」同级；
 * 主进程配置留给跨设备同步的东西（AI Key、账号）。
 */

const STORAGE_KEY = 'zznote.session';

/** 每个笔记库单独记一份：切库时各自的标签不应互相污染。 */
export interface SessionState {
  /** 笔记库 id → 该库打开的路径列表与激活项。 */
  byVault: Record<string, { tabs: string[]; active: string | null }>;
}

const MAX_TABS = 20;

function readAll(): SessionState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { byVault: {} };
    const parsed = JSON.parse(raw) as SessionState;
    // 结构校验只做最浅一层：数据是本机自己写的，坏掉就当没有。
    if (!parsed || typeof parsed !== 'object' || !parsed.byVault) return { byVault: {} };
    return parsed;
  } catch {
    return { byVault: {} };
  }
}

/** 取出某个笔记库上次的会话；没有则返回空。 */
export function loadSession(vaultId: string): { tabs: string[]; active: string | null } {
  const entry = readAll().byVault[vaultId];
  if (!entry || !Array.isArray(entry.tabs)) return { tabs: [], active: null };
  const tabs = entry.tabs.filter((item): item is string => typeof item === 'string');
  // 激活项必须在标签列表里，否则它就是个孤立路径。
  const active = entry.active && tabs.includes(entry.active) ? entry.active : (tabs[0] ?? null);
  return { tabs: tabs.slice(0, MAX_TABS), active };
}

/** 写入某个笔记库的会话。 */
export function saveSession(vaultId: string, tabs: string[], active: string | null): void {
  const state = readAll();
  // 上限 20：太多标签既没人看，也让 localStorage 的值失控。
  state.byVault[vaultId] = { tabs: tabs.slice(0, MAX_TABS), active };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式/配额满时静默失败：恢复会话是锦上添花，不该阻塞应用。
  }
}

/** 关闭某个笔记库时清掉它的会话，避免注册表已经移除却还留着路径。 */
export function clearSession(vaultId: string): void {
  const state = readAll();
  delete state.byVault[vaultId];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 同上，静默。
  }
}
