import { randomUUID } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { createVaultTrashFn, Vault } from './vault';
import type { VaultDescriptor, VaultOptions, VaultState } from './types';

export interface VaultStoreState {
  vaults: VaultDescriptor[];
  activeId: string | null;
}

interface Registered {
  descriptor: VaultDescriptor;
  vault: Vault;
}

/** 多笔记库注册表（手册 03）。持久化由宿主负责，这里只管内存状态。 */
export class VaultRegistry {
  private readonly entries = new Map<string, Registered>();
  private activeId: string | null = null;

  constructor(private readonly options: VaultOptions = {}) {}

  /** 从持久化状态恢复；目录已不可用的笔记库会被跳过。 */
  static async restore(state: VaultStoreState, options: VaultOptions = {}): Promise<VaultRegistry> {
    const registry = new VaultRegistry(options);
    for (const descriptor of state.vaults) {
      try {
        if ((await stat(descriptor.root)).isDirectory()) {
          registry.entries.set(descriptor.id, {
            descriptor,
            vault: registry.makeVault(descriptor.root),
          });
        }
      } catch {
        // 目录被移走或卸载，跳过；不阻塞应用启动。
      }
    }
    const wanted = state.activeId;
    registry.activeId =
      wanted && registry.entries.has(wanted)
        ? wanted
        : (registry.entries.keys().next().value ?? null);
    return registry;
  }

  toState(): VaultStoreState {
    return {
      vaults: [...this.entries.values()].map(({ descriptor }) => descriptor),
      activeId: this.activeId,
    };
  }

  /** 候选更新副本：保留离线库和身份，不重复执行启动时的磁盘筛选。 */
  fork(): VaultRegistry {
    const draft = new VaultRegistry(this.options);
    for (const [id, entry] of this.entries) draft.entries.set(id, entry);
    draft.activeId = this.activeId;
    return draft;
  }

  list(): VaultState[] {
    return [...this.entries.values()].map(({ descriptor }) => ({
      ...descriptor,
      active: descriptor.id === this.activeId,
    }));
  }

  active(): Vault | undefined {
    return this.activeId ? this.entries.get(this.activeId)?.vault : undefined;
  }

  activeRoot(): string | undefined {
    return this.activeId ? this.entries.get(this.activeId)?.descriptor.root : undefined;
  }

  /** 打开已存在的目录；同一目录重复打开时直接切换到它。 */
  async open(root: string, name?: string): Promise<VaultState> {
    const resolved = path.resolve(root);
    try {
      if (!(await stat(resolved)).isDirectory()) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, 'vault path is not a directory');
      }
    } catch (error) {
      if (error instanceof ZzError) throw error;
      throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, 'vault path is not accessible', error);
    }
    const existing = [...this.entries.values()].find(
      ({ descriptor }) => descriptor.root === resolved,
    );
    if (existing) return this.use(existing.descriptor.id);
    return this.add(resolved, name ?? path.basename(resolved));
  }

  /** 新建笔记库：只创建目录与 .zznote/，不写任何用户文件；已打开则直接切换。 */
  async create(root: string, name?: string): Promise<VaultState> {
    const resolved = path.resolve(root);
    await mkdir(path.join(resolved, '.zznote'), { recursive: true });
    return this.open(resolved, name ?? path.basename(resolved));
  }

  close(id: string): void {
    if (!this.entries.delete(id)) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, 'vault is not open');
    }
    if (this.activeId === id) this.activeId = this.entries.keys().next().value ?? null;
  }

  use(id: string): VaultState {
    const entry = this.entries.get(id);
    if (!entry) throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, 'vault is not open');
    this.activeId = id;
    return { ...entry.descriptor, active: true };
  }

  private add(root: string, name: string): VaultState {
    const descriptor: VaultDescriptor = { id: randomUUID(), name, root };
    this.entries.set(descriptor.id, { descriptor, vault: this.makeVault(root) });
    this.activeId = descriptor.id;
    return { ...descriptor, active: true };
  }

  private makeVault(root: string): Vault {
    return new Vault(root, {
      trashFn: this.options.trashFn ?? createVaultTrashFn(root),
    });
  }
}
