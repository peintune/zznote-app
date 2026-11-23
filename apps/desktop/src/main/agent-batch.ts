import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { buildRenameMap, hashContent, isErrno, type RenameMap, type Vault } from '@zznote/core';
import {
  AgentBatchSchema,
  AgentPathSchema,
  ZZ_ERROR_CODES,
  ZzError,
  type AgentBatch,
  type AgentBatchEntry,
} from '@zznote/shared';
import { resolveAgentPath } from './agent-actions';

export function batchError(detail: string): ZzError {
  return new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, detail);
}

export function within(file: string, directory: string): boolean {
  return file === directory || file.startsWith(`${directory}/`);
}

export function parentOf(file: string): string {
  return path.posix.dirname(file).replace(/^\.$/, '');
}

export async function directoryIdentity(vault: Vault, relPath: string): Promise<string> {
  const directory = await resolveAgentPath(vault, relPath);
  const info = await lstat(directory.absolute, { bigint: true });
  if (!info.isDirectory()) throw batchError('目标文件夹不存在。');
  return hashContent(`${info.dev}:${info.ino}`);
}

export async function availableTarget(vault: Vault, target: string) {
  const parent = await resolveAgentPath(vault, parentOf(target));
  if (!parent.exists || !(await lstat(parent.absolute)).isDirectory())
    throw batchError('目标文件夹不存在。');
  const file = await resolveAgentPath(vault, target);
  // lstat also detects dangling links, which realpath treats as missing.
  const taken = await lstat(file.absolute).then(
    () => true,
    (error: unknown) => {
      if (isErrno(error, 'ENOENT')) return false;
      throw error;
    },
  );
  if (taken) throw new ZzError(ZZ_ERROR_CODES.ZZ_ALREADY_EXISTS, '目标已存在。');
  return file;
}

/** File identity and recursive metadata survive moves on the same filesystem. */
export async function itemStamp(absolute: string, signal?: AbortSignal) {
  const hash = createHash('sha256');
  const version = createHash('sha256');
  let items = 0;
  async function visit(file: string, relative: string): Promise<boolean> {
    signal?.throwIfAborted();
    if (++items > 2000) throw batchError('目录条目过多，请拆分批次。');
    const info = await lstat(file, { bigint: true });
    if (!info.isDirectory() && !info.isFile()) throw batchError('清单只移动普通文件和目录。');
    version.update(`${info.ctimeNs},`);
    hash.update(
      JSON.stringify([
        relative,
        `${info.dev}`,
        `${info.ino}`,
        `${info.size}`,
        `${info.mtimeNs}`,
        `${info.mode}`,
      ]),
    );
    if (info.isDirectory()) {
      for (const name of (await readdir(file)).sort())
        await visit(path.join(file, name), `${relative}/${name}`);
    }
    return info.isDirectory();
  }
  const directory = await visit(absolute, '');
  const stamp = hash.digest('hex');
  return { directory, stamp, version: version.update(stamp).digest('hex') };
}

export function batchMap(step: Extract<AgentBatch['steps'][number], { kind: 'move' }>): RenameMap {
  return {
    ...buildRenameMap(step.from, step.to),
    qualified: step.directory ? 'directory' : 'file',
  };
}

export async function previewAgentBatch(
  vault: Vault,
  entries: AgentBatchEntry[],
  signal: AbortSignal,
): Promise<AgentBatch> {
  const folders = entries
    .filter((entry) => entry.kind === 'mkdir')
    .sort((a, b) => a.path.length - b.path.length);
  const moves = entries.filter((entry) => entry.kind === 'move');
  const key = (value: string) => value.normalize('NFC').toLowerCase();
  const destinations = entries.map((entry) => key(entry.kind === 'mkdir' ? entry.path : entry.to));
  if (new Set(destinations).size !== entries.length) throw batchError('清单中有重复目标。');
  const overlaps = (a: string, b: string) => within(key(a), key(b)) || within(key(b), key(a));
  for (const move of moves) {
    if (
      overlaps(move.from, move.to) ||
      moves.some(
        (other) =>
          other !== move &&
          (overlaps(move.from, other.from) ||
            overlaps(move.from, other.to) ||
            overlaps(move.to, other.to)),
      ) ||
      folders.some(
        (folder) =>
          within(key(folder.path), key(move.from)) || within(key(folder.path), key(move.to)),
      )
    ) {
      throw batchError('清单含重叠或互相依赖的移动，请拆成独立批次。');
    }
  }
  const planned = new Set<string>();
  const parents = new Map<string, string>();
  for (const entry of [...folders, ...moves]) {
    signal.throwIfAborted();
    const target = entry.kind === 'mkdir' ? entry.path : entry.to;
    // A parent created earlier in this batch already passed the same path guards.
    if (!planned.has(parentOf(target))) {
      await availableTarget(vault, target);
      parents.set(target, await directoryIdentity(vault, parentOf(target)));
    }
    if (entry.kind === 'mkdir') planned.add(entry.path);
  }
  const concreteMoves = [];
  for (const move of moves) {
    const source = await resolveAgentPath(vault, move.from);
    concreteMoves.push({
      ...move,
      parent: parents.get(move.to),
      ...(await itemStamp(source.absolute, signal)),
    });
  }
  const refs = new Map<string, AgentBatch['references'][number]>();
  const found = concreteMoves.length
    ? await vault.previewQualifiedRenames(concreteMoves.map(batchMap), signal)
    : [];
  signal.throwIfAborted();
  for (const [index, docs] of found.entries()) {
    for (const edit of docs) {
      if (!AgentPathSchema.safeParse(edit.path).success) continue;
      const row = refs.get(edit.path) ?? {
        path: edit.path,
        before: hashContent(edit.before),
        patches: [],
      };
      row.patches.push({ step: index + folders.length, changes: edit.changes });
      refs.set(edit.path, row);
    }
  }
  const plan = AgentBatchSchema.safeParse({
    kind: 'batch',
    steps: [
      ...folders.map((entry) => ({ ...entry, parent: parents.get(entry.path) })),
      ...concreteMoves,
    ],
    references: [...refs.values()],
  });
  if (!plan.success || JSON.stringify(plan.data).length > 75_000)
    throw batchError('变更清单过长，请拆分批次。');
  return plan.data;
}
