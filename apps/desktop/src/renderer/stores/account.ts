/**
 * 账号与 Pro 状态（PLT-03）。
 *
 * 界面只从这里读 tier。**不要在组件里各处调用 `can()`**——
 * 额度判定集中在 `@zznote/platform`，界面只负责展示。
 */

import { computed, ref } from 'vue';

/** Pro 状态（与 IPC 契约一致）。 */
export interface ProStatus {
  pro: boolean;
  available: boolean;
  error: string;
  signedIn: boolean;
  email: string;
  problem: string | null;
}

const status = ref<ProStatus>({
  pro: false,
  available: false,
  error: '',
  signedIn: false,
  email: '',
  problem: null,
});

/** 上次操作的错误（登录失败、下单失败等）。 */
const lastError = ref('');

/** 是否正在请求（用于禁用按钮，防重复点击）。 */
const busy = ref(false);

/** 刷新状态。 */
async function refresh(): Promise<void> {
  const result = await window.zz.account.status({}).catch(() => null);
  if (result?.ok) status.value = result.data;
}

/** 发验证码。 */
async function requestCode(email: string): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true;
  lastError.value = '';
  try {
    const result = await window.zz.account.requestCode({ email });
    if (!result.ok) {
      lastError.value = result.error.message;
      return false;
    }
    return true;
  } catch (error) {
    lastError.value = error instanceof Error ? error.message : '账号服务暂不可用，请稍后重试。';
    return false;
  } finally {
    busy.value = false;
  }
}

/** 登录。 */
async function login(email: string, code: string): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true;
  lastError.value = '';
  try {
    const result = await window.zz.account.login({ email, code });
    if (!result.ok) {
      lastError.value = result.error.message;
      return false;
    }
    status.value = result.data;
    return true;
  } catch (error) {
    lastError.value = error instanceof Error ? error.message : '账号服务暂不可用，请稍后重试。';
    return false;
  } finally {
    busy.value = false;
  }
}

/** 登出。 */
async function logout(): Promise<void> {
  busy.value = true;
  try {
    const result = await window.zz.account.logout({});
    if (result.ok) status.value = result.data;
  } finally {
    busy.value = false;
  }
}

/**
 * 恢复购买。
 *
 * 与登出的差别：只清 error，不动授权——
 * 网络失败时本地授权还在，用户仍是 Pro。
 */
async function restore(): Promise<void> {
  busy.value = true;
  lastError.value = '';
  try {
    const result = await window.zz.account.refresh({});
    if (result.ok) status.value = result.data;
    else lastError.value = result.error.message;
  } finally {
    busy.value = false;
  }
}

/** 购买：下单并打开收银台。 */
async function purchase(sku: string): Promise<boolean> {
  busy.value = true;
  lastError.value = '';
  try {
    const result = await window.zz.account.createOrder({ sku });
    if (!result.ok) {
      lastError.value = result.error.message;
      return false;
    }
    // 地址已由主进程校验过域名，直接交给系统浏览器打开。
    await window.zz.app.openExternal({ url: result.data.checkoutUrl });
    return true;
  } finally {
    busy.value = false;
  }
}

/** 账号 store。 */
export function useAccountStore() {
  return {
    status,
    lastError,
    busy,
    isPro: computed(() => status.value.pro),
    refresh,
    requestCode,
    login,
    logout,
    restore,
    purchase,
  };
}
