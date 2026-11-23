import { stat } from 'node:fs/promises';

import { ZZ_ERROR_CODES, ZzError, type IpcChannel } from '@zznote/shared';
import type { Vault } from '@zznote/core';
import { shell } from 'electron';

import { isExecutable } from './executable-guard';
import { onActiveVaultChanged } from './index-service';
import { readDoc } from './doc-service';
import { readPreview } from './document-preview';
import { handleIpc, type IpcHandler } from './ipc';
import { maybeSnapshot } from './notes-service';
import { activeVault, activeVaultRoot, updateVaults, vaultRegistry } from './vault-service';

/** 笔记库变化后让索引服务换到新的激活库（IDX-01 接线）。 */
function notifyIndexService(): void {
  void onActiveVaultChanged(activeVaultRoot());
}

function requireVault(): Vault {
  const vault = activeVault();
  if (!vault) throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, 'no active vault');
  return vault;
}

/** CORE-01 的 vault.* 处理器。路径守卫在 core 里再做一次，不信任 renderer。 */
export const vaultHandlers: Partial<Record<IpcChannel, IpcHandler>> = {
  'vault.list': (raw) => handleIpc('vault.list', raw, () => ({ vaults: vaultRegistry().list() })),

  'vault.open': (raw) =>
    handleIpc('vault.open', raw, async (input) => {
      const state = await updateVaults((draft) => draft.open(input.root));
      notifyIndexService();
      return state;
    }),

  'vault.create': (raw) =>
    handleIpc('vault.create', raw, async (input) => {
      const state = await updateVaults((draft) => draft.create(input.root, input.name));
      notifyIndexService();
      return state;
    }),

  'vault.close': (raw) =>
    handleIpc('vault.close', raw, async (input) => {
      const vaults = await updateVaults((draft) => {
        draft.close(input.id);
        return draft.list();
      });
      notifyIndexService();
      return { vaults };
    }),

  'vault.use': (raw) =>
    handleIpc('vault.use', raw, async (input) => {
      const state = await updateVaults((draft) => draft.use(input.id));
      notifyIndexService();
      return state;
    }),

  'vault.readFile': (raw) =>
    handleIpc('vault.readFile', raw, async (input) => requireVault().read(input.relPath)),

  'vault.writeFile': (raw) =>
    handleIpc('vault.writeFile', raw, async (input) => {
      // 历史版本：写之前把**磁盘上现有的内容**存成快照。
      //
      // 关键点：快照存的必须是「保存前的内容」而不是「即将写入的内容」——
      // 后者等于把当前版本又存一遍，用户点历史版本会看到一堆和现在一样的副本，
      // 而真正想找回的旧版本反而不在里面（E2E 抓到过）。
      if (input.relPath.endsWith('.md') || input.relPath.endsWith('.markdown')) {
        const previous = await requireVault()
          .read(input.relPath)
          .then((result) => result.content)
          .catch(() => null);
        // 旧内容进快照，新内容只用来算变化量（见 `maybeSnapshot` 的注释）。
        if (previous !== null) {
          await maybeSnapshot(input.relPath, { content: previous }, { content: input.content });
        }
      }
      const version = await requireVault().write(input.relPath, input.content, {
        expected: input.expected,
        force: input.force,
        preserveNewline: input.preserveNewline,
      });
      return { version };
    }),

  'vault.move': (raw) =>
    handleIpc('vault.move', raw, async (input) =>
      requireVault().move(input.from, input.to, { overwrite: input.overwrite }),
    ),

  'vault.deleteFile': (raw) =>
    handleIpc('vault.deleteFile', raw, async (input) => {
      await requireVault().deleteToTrash(input.relPath);
      return { trashed: true as const };
    }),

  'vault.listFiles': (raw) =>
    handleIpc('vault.listFiles', raw, async (input) => ({
      entries: await requireVault().list(input.relPath),
    })),

  'vault.previewRename': (raw) =>
    handleIpc('vault.previewRename', raw, async (input) => ({
      edits: await requireVault().previewRename(input.from, input.to),
    })),

  'vault.renameWithRefs': (raw) =>
    handleIpc('vault.renameWithRefs', raw, async (input) =>
      requireVault().renameWithReferences(input.from, input.to),
    ),

  'vault.readDoc': (raw) =>
    handleIpc('vault.readDoc', raw, async (input) => readDoc(input.relPath)),
  'vault.readPreview': (raw) =>
    handleIpc('vault.readPreview', raw, (input) => readPreview(input.relPath)),

  'vault.writeBinary': (raw) =>
    handleIpc('vault.writeBinary', raw, async (input) => {
      // base64 → Uint8Array；主进程只做解码与落盘，命名与路径由渲染层决定。
      const data = Buffer.from(input.base64, 'base64');
      await requireVault().writeBinary(input.relPath, data);
      return { relPath: input.relPath, size: data.byteLength };
    }),

  'vault.mkdir': (raw) =>
    handleIpc('vault.mkdir', raw, async (input) => {
      await requireVault().mkdir(input.relPath);
      return { created: true as const };
    }),

  /**
   * UI-03：在系统文件管理器里定位。
   *
   * 目录用 `openPath`（进到目录里），文件用 `showItemInFolder`（选中它）——
   * 与 Finder/资源管理器的语义一致，也是旧版「显示所在目录」的行为。
   */
  'vault.revealInFolder': (raw) =>
    handleIpc('vault.revealInFolder', raw, async (input) => {
      const resolved = await requireVault().resolve(input.relPath);
      if (!resolved.exists) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '要显示的条目不存在');
      }
      if (input.relPath === '') {
        await shell.openPath(resolved.absolute);
      } else if (resolved.absolute && (await isDirectory(resolved.absolute))) {
        await shell.openPath(resolved.absolute);
      } else {
        shell.showItemInFolder(resolved.absolute);
      }
      return { revealed: true as const };
    }),

  /**
   * UI-03：用系统默认应用打开。
   *
   * 规则 6 要求「只允许笔记库里的文件，可执行文件要先确认」——这里没有确认
   * 对话框，所以对可执行文件一律拒绝。用户真要跑脚本，自己开终端更合适，
   * 从笔记应用里双击运行脚本没有任何安全边界可言。
   */
  'vault.openExternalFile': (raw) =>
    handleIpc('vault.openExternalFile', raw, async (input) => {
      const resolved = await requireVault().resolve(input.relPath);
      if (!resolved.exists) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '文件不存在');
      }
      if (await isExecutable(resolved.absolute)) {
        throw new ZzError(
          ZZ_ERROR_CODES.ZZ_INVALID_INPUT,
          '出于安全考虑，不能用系统打开可执行文件',
        );
      }
      const message = await shell.openPath(resolved.absolute);
      // openPath 用空字符串表示成功；非空是系统给的原因。
      return { opened: message === '' };
    }),
};

/** 常量之外的判断，单独放函数里便于单测替换。 */
async function isDirectory(absolute: string): Promise<boolean> {
  try {
    return (await stat(absolute)).isDirectory();
  } catch {
    return false;
  }
}
