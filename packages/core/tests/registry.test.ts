import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { VaultRegistry } from '../src/registry';

let work: string;

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'zz-registry-'));
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('VaultRegistry 多笔记库', () => {
  it('create 只建目录与 .zznote/，不写用户文件', async () => {
    const root = path.join(work, 'new');
    const registry = new VaultRegistry();
    const state = await registry.create(root, '工作');
    expect(state.active).toBe(true);
    expect(state.name).toBe('工作');
    expect(existsSync(path.join(root, '.zznote'))).toBe(true);
    expect(existsSync(path.join(root, 'note.md'))).toBe(false);
  });

  it('打开多个笔记库并切换、关闭', async () => {
    const registry = new VaultRegistry();
    const first = await registry.create(path.join(work, 'a'));
    const second = await registry.create(path.join(work, 'b'));
    expect(registry.list()).toHaveLength(2);
    expect(registry.activeRoot()).toBe(second.root);

    const used = registry.use(first.id);
    expect(used.active).toBe(true);
    expect(registry.activeRoot()).toBe(first.root);
    expect(registry.list().find((vault) => vault.id === second.id)?.active).toBe(false);

    registry.close(first.id);
    expect(registry.list()).toHaveLength(1);
    expect(registry.activeRoot()).toBe(second.root);
  });

  it('重复打开同一目录时直接切换到它，不产生重复项', async () => {
    const registry = new VaultRegistry();
    const root = path.join(work, 'a');
    const state = await registry.create(root);
    const again = await registry.open(root);
    expect(again.id).toBe(state.id);
    expect(registry.list()).toHaveLength(1);
  });

  it('打开不存在的目录返回 ZZ_VAULT_NOT_FOUND', async () => {
    const registry = new VaultRegistry();
    await expect(registry.open(path.join(work, 'missing'))).rejects.toMatchObject({
      code: 'ZZ_VAULT_NOT_FOUND',
    });
  });

  it('toState → restore 能恢复，丢失的目录被跳过', async () => {
    const registry = new VaultRegistry();
    const kept = await registry.create(path.join(work, 'kept'));
    const lost = await registry.create(path.join(work, 'lost'));
    rmSync(lost.root, { recursive: true, force: true });
    const restored = await VaultRegistry.restore(registry.toState());
    expect(restored.list()).toHaveLength(1);
    expect(restored.activeRoot()).toBe(kept.root);
  });

  it('空注册表的 activeRoot 与 active 都是 undefined', () => {
    const registry = new VaultRegistry();
    expect(registry.activeRoot()).toBeUndefined();
    expect(registry.active()).toBeUndefined();
    expect(registry.toState()).toEqual({ vaults: [], activeId: null });
  });
});
