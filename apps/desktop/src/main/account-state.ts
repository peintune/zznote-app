/**
 * 账号服务的持有者（PLT-03）。
 *
 * 与 `telemetry-state` 同样的理由：IPC 与启动流程都要取它，
 * 而 `account-service` 依赖 `@zznote/platform` 的构造细节，
 * 直接互相 import 会有循环与测试负担。
 */

import type { AccountService } from './account-service';

let current: AccountService | null = null;

/** 安装（启动时调用一次）。 */
export function installAccount(service: AccountService): void {
  current = service;
}

/** 取当前实例。 */
export function accountService(): AccountService | null {
  return current;
}

/**
 * 当前套餐（供功能判定用）。
 *
 * 未初始化时返回 `free`——**失败要往保守方向走**：
 * 把未登录用户当 Pro 会白送功能。
 */
export function currentTier(): 'free' | 'pro' {
  return current?.tier() ?? 'free';
}
