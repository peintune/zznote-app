import { link, lstat, mkdir, rename, unlink } from 'node:fs/promises';
import { hashContent, isErrno, rewriteReferences, type Vault } from '@zznote/core';
import { ZzError, type AgentBatch, type AgentBatchReceipt } from '@zznote/shared';
import { resolveAgentPath } from './agent-actions';
import {
  availableTarget,
  batchError,
  batchMap,
  directoryIdentity,
  itemStamp,
  parentOf,
  within,
} from './agent-batch';

type Row = NonNullable<AgentBatchReceipt['steps'][number]>;
type Step = AgentBatch['steps'][number];
const conflict = (reason: string): Row => ({ status: 'conflict', reason });

async function moveItem(
  vault: Vault,
  step: Extract<Step, { kind: 'move' }>,
  replay: boolean,
  starting: () => void,
): Promise<Row> {
  const source = await resolveAgentPath(vault, step.from);
  const target = await resolveAgentPath(vault, step.to);
  if (replay && target.exists && (await itemStamp(target.absolute)).stamp === step.stamp) {
    if (source.exists) {
      if (step.directory || (await itemStamp(source.absolute)).stamp !== step.stamp)
        return conflict('原位置已出现新条目。');
      // Recover an interrupted link/unlink move. The destination is the same inode.
      await unlink(source.absolute);
    }
    return { status: 'done' };
  }
  if (!source.exists) return conflict('源条目在预览后已改变。');
  const current = await itemStamp(source.absolute);
  if (current.stamp !== step.stamp || (step.version && current.version !== step.version))
    return conflict('源条目在预览后已改变。');
  const free = await availableTarget(vault, step.to);
  starting();
  if (step.directory) await rename(source.absolute, free.absolute);
  else {
    const prior = await lstat(source.absolute, { bigint: true });
    await link(source.absolute, free.absolute);
    if ((await itemStamp(source.absolute)).stamp !== step.stamp) {
      const created = await lstat(free.absolute, { bigint: true });
      if (created.dev === prior.dev && created.ino === prior.ino) await unlink(free.absolute);
      return conflict('移动期间源文件发生变化。');
    }
    await unlink(source.absolute);
  }
  return { status: 'done' };
}

function failed(error: unknown): Row {
  if (error instanceof ZzError) return conflict(error.message);
  if (isErrno(error, 'EEXIST') || isErrno(error, 'ENOENT'))
    return conflict('原路径或目标状态发生变化。');
  if (isErrno(error, 'EXDEV')) return { status: 'failed', reason: '源和目标位于不同的文件系统。' };
  return { status: 'failed', reason: '系统未能完成这项操作。' };
}

export async function applyAgentBatch(
  vault: Vault,
  batch: AgentBatch,
  previous: AgentBatchReceipt | undefined,
  dirty: readonly string[],
  retry: boolean,
  persist: (receipt: AgentBatchReceipt) => void,
): Promise<AgentBatchReceipt> {
  const receipt: AgentBatchReceipt = {
    steps: batch.steps.map((_, i) => previous?.steps[i] ?? null),
    references: batch.references.map((_, i) => previous?.references[i] ?? null),
  };
  const execute = async (
    rows: AgentBatchReceipt['steps'],
    i: number,
    operation: (previous: Row | null, record: (row: Row) => void) => Promise<Row>,
  ) => {
    const before = rows[i] ?? null;
    if (before?.status === 'done' || (before && before.status !== 'running' && !retry)) return;
    const record = (after: Row) => {
      rows[i] = after;
      persist(receipt);
    };
    let result: Row;
    try {
      result = await operation(before, record);
    } catch (error) {
      result = failed(error);
      const started = rows[i];
      if (started?.status === 'running' || started?.started)
        result = { ...result, started: true, ...(started.after ? { after: started.after } : {}) };
    }
    record(result);
  };
  // Bind newly created parents to this batch so a blocked mkdir cannot silently
  // grant permission to move into a directory created by a different operation.
  const folderIndexes = new Map(
    batch.steps.flatMap((step, i) => (step.kind === 'mkdir' ? [[step.path, i] as const] : [])),
  );
  for (const [i, step] of batch.steps.entries()) {
    await execute(receipt.steps, i, async (before, record) => {
      const target = step.kind === 'mkdir' ? step.path : step.to;
      const parentIndex = folderIndexes.get(parentOf(target));
      if (parentIndex !== undefined && receipt.steps[parentIndex]?.status !== 'done') {
        return { status: 'skipped', reason: '上级文件夹尚未创建。' };
      }
      const expectedParent =
        parentIndex === undefined ? step.parent : receipt.steps[parentIndex]?.after;
      if (expectedParent && (await directoryIdentity(vault, parentOf(target))) !== expectedParent) {
        return conflict('目标文件夹在预览后已改变。');
      }
      if (step.kind === 'move') {
        if (dirty.some((file) => within(file, step.from) || within(file, step.to)))
          return conflict('请先保存编辑器中打开的文件。');
        return moveItem(vault, step, before?.status === 'running' || before?.started === true, () =>
          record({ status: 'running' }),
        );
      }
      const free = await availableTarget(vault, step.path);
      record({ status: 'running' });
      await mkdir(free.absolute);
      return { status: 'done', after: await directoryIdentity(vault, step.path) };
    });
  }
  for (const [i, ref] of batch.references.entries()) {
    await execute(receipt.references, i, async (before, record) => {
      const livePath = batch.steps.reduce(
        (file, step, index) =>
          step.kind === 'move' && receipt.steps[index]?.status === 'done' && within(file, step.from)
            ? step.to + file.slice(step.from.length)
            : file,
        ref.path,
      );
      if (dirty.includes(livePath) || dirty.includes(ref.path))
        return conflict('引用所在笔记有未保存的更改。');
      const path = await resolveAgentPath(vault, livePath);
      if (!path.exists || !(await lstat(path.absolute)).isFile())
        return conflict('引用所在笔记已不存在。');
      const original = await vault.read(livePath);
      const hash = hashContent(original.content);
      if (before?.after === hash) return { status: 'done' };
      if (hash !== ref.before) return conflict('引用所在笔记在预览后已改变。');
      let text = original.content;
      let pending = 0;
      for (const patch of ref.patches) {
        const step = batch.steps[patch.step];
        if (step?.kind !== 'move') throw batchError('引用清单无效。');
        if (receipt.steps[patch.step]?.status !== 'done') {
          pending += 1;
          continue;
        }
        const edit = rewriteReferences(ref.path, text, batchMap(step));
        if (!edit || JSON.stringify(edit.changes) !== JSON.stringify(patch.changes))
          return conflict('引用内容与已审阅的清单不一致。');
        text = edit.after;
      }
      // Shared references wait for all their moves and are written only once.
      if (pending) return { status: 'skipped', reason: '等待相关条目移动成功。' };
      const after = hashContent(text);
      record({ status: 'running', after });
      await vault.write(livePath, text, {
        expected: { ...original.version, hash },
        async onBeforeRename() {
          if ((await vault.read(livePath)).version.hash !== hash)
            throw batchError('引用笔记在写入前发生变化。');
        },
      });
      return { status: 'done' };
    });
  }
  return receipt;
}
