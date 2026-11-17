import path from 'node:path';

import { app } from 'electron';

import { activeVaultRoot } from './vault-service';

/**
 * 应用数据位置。E2E 通过环境变量注入独立临时目录，
 * 保证测试不会碰到真实 userData 或笔记库（02 测试要求）。
 */
export function configurePaths(): void {
  const override = process.env.ZZNOTE_USER_DATA;
  if (override) app.setPath('userData', path.resolve(override));
}

/** CORE-01 起，笔记库根目录由注册表提供（打开/切换/关闭多笔记库）。 */
export function vaultRoot(): string | undefined {
  return activeVaultRoot();
}

export function isE2E(): boolean {
  return process.env.ZZNOTE_E2E === '1';
}
