import { randomBytes } from 'node:crypto';
import { link, open, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';

/** 临时文件后缀。手册 03 的 `<文件名>.zznote-tmp`，加随机段避免并发写互相踩踏。 */
const TMP_PATTERN = /\.zznote-tmp-[0-9a-f]{12}$/;

export interface AtomicWriteOptions {
  /** 仅新建。link 以原子方式提交，目标并发出现时会返回 EEXIST。 */
  exclusive?: boolean;
  /** 仅用于测试：rename 之前插入钩子，可在此模拟进程被 kill。 */
  onBeforeRename?: () => void | Promise<void>;
}

function tempName(absolute: string): string {
  const suffix = randomBytes(6).toString('hex');
  return path.join(path.dirname(absolute), `.${path.basename(absolute)}.zznote-tmp-${suffix}`);
}

/** 目录 fsync：让 rename 在掉电后也持久化。部分平台不支持，忽略即可。 */
async function syncDirectory(dir: string): Promise<void> {
  let handle;
  try {
    handle = await open(dir, 'r');
    await handle.sync();
  } catch {
    // Windows / 某些网络文件系统不支持目录 fsync，rename 本身仍是原子的。
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * 原子写入：临时文件 → fsync → rename → 目录 fsync。
 * 任何步骤失败都会清理临时文件，目标文件保持原样，不会留下半截文件。
 */
export async function writeFileAtomic(
  absolute: string,
  content: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const temporary = tempName(absolute);
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(content);
    await handle.sync();
    if (options.onBeforeRename) await options.onBeforeRename();
    await handle.close();
    handle = undefined;
    if (options.exclusive) {
      await link(temporary, absolute);
      await rm(temporary, { force: true }).catch(() => undefined);
    } else {
      await rename(temporary, absolute);
    }
    await syncDirectory(path.dirname(absolute));
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** 崩溃后清理残留的临时文件；只清理本模块命名的文件，绝不碰用户文件。 */
export async function cleanupTempFiles(dir: string): Promise<number> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return 0;
  }
  const stale = entries.filter((name) => TMP_PATTERN.test(name));
  for (const name of stale) {
    await rm(path.join(dir, name), { force: true }).catch(() => undefined);
  }
  return stale.length;
}

/** 供测试断言临时文件命名格式。 */
export function isTempFileName(name: string): boolean {
  return TMP_PATTERN.test(name);
}
