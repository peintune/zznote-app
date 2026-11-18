import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

const context = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => context.userData },
  shell: { trashItem: vi.fn() },
}));

import {
  activeVaultId,
  initVaultService,
  updateVaults,
  vaultRegistry,
} from '../src/main/vault-service';

afterEach(() => {
  if (context.userData) rmSync(context.userData, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function fixture() {
  context.userData = mkdtempSync(path.join(os.tmpdir(), 'zz-vault-selection-'));
  vi.stubEnv('ZZNOTE_VAULT_ROOT', '');
  vi.stubEnv('ZZNOTE_E2E', '1');
  await initVaultService();
  const a = await updateVaults((registry) => registry.create(path.join(context.userData, 'a')));
  const b = await updateVaults((registry) => registry.create(path.join(context.userData, 'b')));
  await updateVaults((registry) => registry.use(a.id));
  return { a, b };
}

it('注册表持久化失败不改变主进程当前笔记库', async () => {
  const { a, b } = await fixture();
  const filename = path.join(context.userData, 'vaults.json');
  rmSync(filename);
  mkdirSync(filename);
  await expect(updateVaults((registry) => registry.use(b.id))).rejects.toThrow();
  expect(activeVaultId()).toBe(a.id);
});

it('异步修改期间不暴露新库，并发更新依次提交而不丢记录', async () => {
  const { a, b } = await fixture();
  let resume!: () => void;
  let markEntered!: () => void;
  const waiting = new Promise<void>((resolve) => (resume = resolve));
  const entered = new Promise<void>((resolve) => (markEntered = resolve));
  const first = updateVaults(async (registry) => {
    registry.use(b.id);
    markEntered();
    await waiting;
  });
  const second = updateVaults((registry) => registry.create(path.join(context.userData, 'c')));
  await entered;
  expect(activeVaultId()).toBe(a.id);
  resume();
  await first;
  const c = await second;
  expect(activeVaultId()).toBe(c.id);
  expect(vaultRegistry().list()).toHaveLength(3);
});

it('暂时离线的其他笔记库不被切库操作移除，重新挂载后保留身份', async () => {
  const { b } = await fixture();
  const offline = path.join(context.userData, 'offline-b');
  renameSync(b.root, offline);
  await updateVaults((registry) => registry.create(path.join(context.userData, 'c')));
  expect(
    vaultRegistry()
      .list()
      .some((vault) => vault.id === b.id),
  ).toBe(true);
  renameSync(offline, b.root);
  const reopened = await updateVaults((registry) => registry.open(b.root));
  expect(reopened.id).toBe(b.id);
});
