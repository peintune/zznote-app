import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  VaultRegistry,
  writeFileAtomic,
  type Vault,
  type VaultOptions,
  type VaultStoreState,
} from '@zznote/core';
import { app, shell } from 'electron';

const STORE_FILE = 'vaults.json';
let registry: VaultRegistry | undefined;
let mutations: Promise<unknown> = Promise.resolve();

function vaultOptions(): VaultOptions {
  return {
    trashFn: process.env.ZZNOTE_E2E === '1' ? undefined : (absolute) => shell.trashItem(absolute),
  };
}

function isStoreState(value: unknown): value is VaultStoreState {
  if (typeof value !== 'object' || value === null || !('vaults' in value)) return false;
  const state = value as { vaults?: unknown; activeId?: unknown };
  return (
    Array.isArray(state.vaults) &&
    state.vaults.every(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { id?: unknown }).id === 'string' &&
        typeof (entry as { root?: unknown }).root === 'string' &&
        typeof (entry as { name?: unknown }).name === 'string',
    ) &&
    (state.activeId === null || typeof state.activeId === 'string')
  );
}

async function readState(file: string): Promise<VaultStoreState> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (isStoreState(parsed)) return parsed;
  } catch {
    // 首次启动或状态文件损坏：从空状态开始，不阻塞启动。
  }
  return { vaults: [], activeId: null };
}

/** 持久化只写 userData，绝不写笔记库（手册 03）。 */
export async function persistVaults(
  state = registry?.toState() ?? { vaults: [], activeId: null },
): Promise<void> {
  const file = path.join(app.getPath('userData'), STORE_FILE);
  await writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
}

/** 先保存候选注册表，再发布到主进程；失败时界面与主进程都仍使用旧库。 */
export function updateVaults<T>(change: (draft: VaultRegistry) => T | Promise<T>): Promise<T> {
  const pending = mutations.then(async () => {
    const draft = vaultRegistry().fork();
    const result = await change(draft);
    await persistVaults(draft.toState());
    registry = draft;
    return result;
  });
  mutations = pending.catch(() => undefined);
  return pending;
}

export async function initVaultService(): Promise<void> {
  const file = path.join(app.getPath('userData'), STORE_FILE);
  const state = await readState(file);
  // 生产走系统回收站（Electron 官方 API）；E2E 不碰用户废纸篓，
  // 由 core 的 .zznote/trash/ 兜底（手册 03 的保留位置）。
  registry = await VaultRegistry.restore(state, vaultOptions());

  // M0-02 的 E2E 环境变量注入口保留；正常路径由设置页/文件选择器打开笔记库。
  const override = process.env.ZZNOTE_VAULT_ROOT;
  if (override) await registry.open(path.resolve(override));
  await persistVaults();
}

export function vaultRegistry(): VaultRegistry {
  if (!registry) throw new Error('[vault] service is not initialized');
  return registry;
}

export function activeVault(): Vault | undefined {
  return registry?.active();
}

/** zznote-file://vault/ 的根目录由注册表提供，不再从环境变量直接读。 */
export function activeVaultRoot(): string | undefined {
  return registry?.activeRoot();
}

/** 会话隔离使用稳定注册表 id，不能用根路径代替。 */
export function activeVaultId(): string | undefined {
  return registry?.toState().activeId ?? undefined;
}
