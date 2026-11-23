import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Vault } from '@zznote/core';
import type { AgentBatchReceipt } from '@zznote/shared';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { previewAgentBatch } from '../src/main/agent-batch';
import { applyAgentBatch } from '../src/main/agent-batch-apply';

let root: string;
let vault: Vault;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'zz-agent-batch-'));
  vault = new Vault(root);
  await mkdir(path.join(root, 'in'));
  await mkdir(path.join(root, 'out'));
  await writeFile(path.join(root, 'in/A.md'), 'A');
  await writeFile(path.join(root, 'in/B.md'), 'B');
  await writeFile(path.join(root, 'links.md'), '[[in/A]] 和 [[in/B]]\n\n`[[in/A]]`');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
const signal = new AbortController().signal;

it('previews an exact list, applies unrelated items, and retries a collision without replaying completed moves', async () => {
  const plan = await previewAgentBatch(
    vault,
    [
      { kind: 'mkdir', path: 'out/new' },
      { kind: 'move', from: 'in/A.md', to: 'out/new/A.md' },
      { kind: 'move', from: 'in/B.md', to: 'out/Renamed.md' },
    ],
    signal,
  );
  expect(await readFile(path.join(root, 'in/A.md'), 'utf8')).toBe('A');
  expect(plan.references[0]?.patches).toHaveLength(2);
  await writeFile(path.join(root, 'out/Renamed.md'), 'collision');
  const first = await applyAgentBatch(vault, plan, undefined, [], false, () => undefined);
  expect(first.steps.map((row) => row?.status)).toEqual(['done', 'done', 'conflict']);
  expect(first.references[0]?.status).toBe('skipped');
  expect(await readFile(path.join(root, 'out/Renamed.md'), 'utf8')).toBe('collision');
  await rm(path.join(root, 'out/Renamed.md'));
  const second = await applyAgentBatch(vault, plan, first, [], true, () => undefined);
  expect(second.steps.map((row) => row?.status)).toEqual(['done', 'done', 'done']);
  expect(second.references[0]?.status).toBe('done');
  expect(await readFile(path.join(root, 'links.md'), 'utf8')).toBe(
    '[[out/new/A]] 和 [[out/Renamed]]\n\n`[[in/A]]`',
  );
});

it('recovers a move committed before the receipt was stored', async () => {
  const plan = await previewAgentBatch(
    vault,
    [{ kind: 'move', from: 'in/A.md', to: 'out/A.md' }],
    signal,
  );
  let saved: AgentBatchReceipt | undefined;
  await expect(
    applyAgentBatch(vault, plan, undefined, [], false, (receipt) => {
      if (receipt.steps[0]?.status === 'done') throw new Error('interruption');
      saved = structuredClone(receipt);
    }),
  ).rejects.toThrow('interruption');
  expect(saved?.steps[0]?.status).toBe('running');
  expect(await readFile(path.join(root, 'out/A.md'), 'utf8')).toBe('A');
  const recovered = await applyAgentBatch(vault, plan, saved, [], false, () => undefined);
  expect(recovered.steps[0]?.status).toBe('done');
  expect(recovered.references[0]?.status).toBe('done');
});

it('moves a whole directory and updates the qualified links to its descendants', async () => {
  const plan = await previewAgentBatch(
    vault,
    [{ kind: 'move', from: 'in', to: 'out/renamed' }],
    signal,
  );
  expect(plan.steps[0]).toMatchObject({ kind: 'move', directory: true });
  const receipt = await applyAgentBatch(vault, plan, undefined, [], false, () => undefined);
  expect(receipt.steps[0]?.status).toBe('done');
  expect(await readFile(path.join(root, 'out/renamed/B.md'), 'utf8')).toBe('B');
  expect(await readFile(path.join(root, 'links.md'), 'utf8')).toBe(
    '[[out/renamed/A]] 和 [[out/renamed/B]]\n\n`[[in/A]]`',
  );
});

it('rejects symlink sources and preserves unsaved or externally changed files', async () => {
  await symlink('in/A.md', path.join(root, 'alias.md'));
  await expect(
    previewAgentBatch(vault, [{ kind: 'move', from: 'alias.md', to: 'out/A.md' }], signal),
  ).rejects.toThrow('符号链接');
  const plan = await previewAgentBatch(
    vault,
    [
      { kind: 'move', from: 'in/A.md', to: 'out/A.md' },
      { kind: 'move', from: 'in/B.md', to: 'out/B.md' },
    ],
    signal,
  );
  await writeFile(path.join(root, 'in/B.md'), 'edited');
  const receipt = await applyAgentBatch(
    vault,
    plan,
    undefined,
    ['in/A.md'],
    false,
    () => undefined,
  );
  expect(receipt.steps.map((row) => row?.status)).toEqual(['conflict', 'conflict']);
  expect(await readFile(path.join(root, 'in/A.md'), 'utf8')).toBe('A');
  expect(await readFile(path.join(root, 'in/B.md'), 'utf8')).toBe('edited');
});
