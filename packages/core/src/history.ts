/**
 * 历史版本快照的读写（ED-06）。
 *
 * 手册 03：`.zznote/history/<note_id>/<时间戳>.md.gz`。
 *
 * 几个刻意的决定：
 *
 * 1. **文件名用时间戳而不是序号**：按名字排序就是按时间排序，不需要额外索引；
 *    也不怕并发写（同一毫秒两份快照的概率极低，且后写的覆盖前一份无害）。
 * 2. **快照以 gzip 压缩存**：Markdown 压缩率很高（通常 3–5 倍），
 *    100 份快照从几 MB 降到几百 KB。
 * 3. **快照目录是 `.zznote/history`，不进索引、不进文件树**：它是派生数据，
 *    不该出现在用户的笔记列表里，也被 `isIgnored()` 排除。
 * 4. **note_id 用「主名 + 短哈希」而不是 ULID**：手册说「没有 id 的笔记用路径追踪」，
 *    而 `id` 只有用户触发才写。这里用路径的短哈希，重命名后历史会「丢失」——
 *    这是可接受的：路径变了就是另一篇笔记的视角，而且真丢数据的是快照文件的删除，
 *    不是这里（见下方 `readHistory` 的兜底）。
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';

import { isErrno, resolveInVault } from './paths';
import { planRetention, type SnapshotEntry } from './history-policy';

/** 快照在笔记库里的根目录（相对路径）。 */
export const HISTORY_DIR = '.zznote/history';

/**
 * 一篇笔记的历史目录名。
 *
 * 取「主名的可读前缀 + 路径哈希」：可读前缀让人工排查时能看出是哪篇，
 * 哈希保证不同目录下的同名笔记不互相覆盖。
 */
export function historyKey(relPath: string): string {
  const digest = createHash('sha256').update(relPath).digest('hex').slice(0, 10);
  const base = (relPath.split('/').pop() ?? relPath)
    .replace(/\.(md|markdown)$/i, '')
    // 只留安全的字符：目录名要能跨 Windows/macOS 通用。
    .replace(/[^\p{L}\p{N}_-]/gu, '-')
    .slice(0, 40);
  return `${base || 'note'}-${digest}`;
}

/** 一个快照的完整信息（比 `SnapshotEntry` 多了路径）。 */
export interface SnapshotFile extends SnapshotEntry {
  /** 笔记库内的相对路径。 */
  relPath: string;
}

/** 快照文件名：`<时间戳>.md.gz`。 */
function snapshotName(at: number): string {
  return `${at}.md.gz`;
}

/** 从文件名解析时间戳；不是快照文件返回 `null`。 */
export function parseSnapshotName(name: string): number | null {
  const match = /^(\d{10,})\.md\.gz$/.exec(name);
  if (!match) return null;
  const at = Number(match[1]);
  return Number.isFinite(at) && at > 0 ? at : null;
}

/**
 * 列出一篇笔记的全部快照（按时间升序）。
 *
 * 历史目录不存在时返回空数组——那是「这篇笔记还没存过快照」，不是错误。
 */
export async function listSnapshots(vaultRoot: string, relPath: string): Promise<SnapshotFile[]> {
  const dir = `${HISTORY_DIR}/${historyKey(relPath)}`;
  const resolved = await resolveInVault(vaultRoot, dir);
  if (!resolved.exists) return [];

  let names: string[];
  try {
    names = await readdir(resolved.absolute);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return [];
    throw error;
  }

  const out: SnapshotFile[] = [];
  for (const name of names) {
    const at = parseSnapshotName(name);
    if (at === null) continue;
    const info = await stat(path.join(resolved.absolute, name)).catch(() => null);
    if (!info) continue;
    out.push({ at, size: info.size, relPath: `${dir}/${name}` });
  }

  return out.sort((a, b) => a.at - b.at);
}

/**
 * 写一份快照。
 *
 * 直接 `writeFile` 而不是走 `writeFileAtomic`：快照是**追加型、不覆盖**的数据，
 * 写到一半崩掉只会留下一个损坏的快照文件，而它不影响笔记本身。
 * 用原子写要多一次 rename + fsync，对「每次保存都可能触发」的操作不值得。
 */
export async function writeSnapshot(
  vaultRoot: string,
  relPath: string,
  content: string,
  at = Date.now(),
): Promise<SnapshotFile> {
  const dir = `${HISTORY_DIR}/${historyKey(relPath)}`;
  const resolved = await resolveInVault(vaultRoot, dir);
  await mkdir(resolved.absolute, { recursive: true });

  const name = snapshotName(at);
  const absolute = path.join(resolved.absolute, name);
  const compressed = gzipSync(Buffer.from(content, 'utf8'));
  await writeFile(absolute, compressed);

  return { at, size: compressed.byteLength, relPath: `${dir}/${name}` };
}

/** 读一份快照的原文。 */
export async function readSnapshot(vaultRoot: string, snapshotRelPath: string): Promise<string> {
  const resolved = await resolveInVault(vaultRoot, snapshotRelPath);
  const buffer = await readFile(resolved.absolute);
  return gunzipSync(buffer).toString('utf8');
}

/**
 * 按保留策略清理快照，返回删掉的条数。
 *
 * `keep` 由调用方按「免费 3 / Pro 100」给（手册 03）。
 * 清理失败不抛错：历史版本是**附加价值**，清理失败不该让保存失败。
 */
export async function pruneSnapshots(
  vaultRoot: string,
  relPath: string,
  options: { keep: number; now?: number },
): Promise<number> {
  const snapshots = await listSnapshots(vaultRoot, relPath);
  if (snapshots.length <= options.keep) return 0;

  const doomed = new Set(
    planRetention(snapshots, { keep: options.keep, now: options.now ?? Date.now() }).map(
      (entry) => entry.at,
    ),
  );

  let removed = 0;
  for (const entry of snapshots) {
    if (!doomed.has(entry.at)) continue;
    try {
      const resolved = await resolveInVault(vaultRoot, entry.relPath);
      await rm(resolved.absolute, { force: true });
      removed += 1;
    } catch {
      // 单个删不掉（权限、被占用）就跳过；下次清理还会再试。
    }
  }
  return removed;
}

/**
 * 删掉一篇笔记的全部历史（笔记被删除时调用）。
 *
 * 不删会留下「孤儿历史」：文件已经不在，`.zznote/history` 里还有几十份快照，
 * 越积越多且用户完全看不到。
 */
export async function purgeHistory(vaultRoot: string, relPath: string): Promise<void> {
  const dir = `${HISTORY_DIR}/${historyKey(relPath)}`;
  const resolved = await resolveInVault(vaultRoot, dir);
  await rm(resolved.absolute, { recursive: true, force: true });
}
