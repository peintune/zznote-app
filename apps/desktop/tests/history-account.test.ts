import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Vault, listSnapshots, writeSnapshot } from '@zznote/core';
import { afterEach, expect, it, vi } from 'vitest';
const identity = vi.hoisted(() => ({ signedIn: false }));
vi.mock('../src/main/account-state', () => ({
  accountService: () => ({ current: () => identity }),
}));
vi.mock('../src/main/vault-service', () => ({ activeVault: () => undefined }));
import { listHistory, readHistory, restoreHistory } from '../src/main/notes-service';
const roots: string[] = [];
afterEach(() => {
  identity.signedIn = false;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
async function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-history-account-'));
  roots.push(root);
  writeFileSync(path.join(root, 'note.md'), 'current content');
  await writeSnapshot(root, 'note.md', 'old content');
  const vault = new Vault(root);
  const at = (await listHistory(vault, { relPath: 'note.md' })).snapshots[0]!.at;
  return { root, vault, input: { relPath: 'note.md', at } };
}
it('unsigned users may preview but cannot restore, even through the main service', async () => {
  const { root, vault, input } = await fixture();
  expect(await readHistory(vault, input)).toEqual({ content: 'old content' });
  const before = await listSnapshots(root, 'note.md');
  await expect(restoreHistory(vault, input)).rejects.toMatchObject({
    code: 'ZZ_ACCOUNT_SIGNIN_REQUIRED',
  });
  expect(readFileSync(path.join(root, 'note.md'), 'utf8')).toBe('current content');
  expect(await listSnapshots(root, 'note.md')).toEqual(before);
});
it('a registered signed-in user restores with a backup; logout blocks future restores', async () => {
  const { root, vault, input } = await fixture();
  identity.signedIn = true;
  expect(await restoreHistory(vault, input)).toEqual({ restored: true, content: 'old content' });
  expect(readFileSync(path.join(root, 'note.md'), 'utf8')).toBe('old content');
  const entries = await listSnapshots(root, 'note.md');
  const previews = await Promise.all(
    entries.map((entry) => readHistory(vault, { relPath: 'note.md', at: entry.at })),
  );
  expect(previews.some((p) => p.content === 'current content')).toBe(true);
  identity.signedIn = false;
  await expect(restoreHistory(vault, input)).rejects.toMatchObject({
    code: 'ZZ_ACCOUNT_SIGNIN_REQUIRED',
  });
});
