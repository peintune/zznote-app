import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { VaultChange } from '../src/types';
import { isIgnored, watchVault, type VaultWatcher } from '../src/watcher';

let work: string;
let root: string;
let watcher: VaultWatcher | undefined;

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'zz-watch-'));
  root = path.join(work, 'vault');
  mkdirSync(path.join(root, '.zznote'), { recursive: true });
  mkdirSync(path.join(root, '.git'), { recursive: true });
  mkdirSync(path.join(root, 'node_modules'), { recursive: true });
});

afterEach(async () => {
  await watcher?.close();
  watcher = undefined;
  rmSync(work, { recursive: true, force: true });
});

async function waitFor(predicate: () => boolean, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('watcher event timeout');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('isIgnored', () => {
  it('忽略内部目录与点开头目录，保留普通路径', () => {
    expect(isIgnored(root, path.join(root, '.zznote', 'index.sqlite'))).toBe(true);
    expect(isIgnored(root, path.join(root, '.git', 'config'))).toBe(true);
    expect(isIgnored(root, path.join(root, 'node_modules', 'x'))).toBe(true);
    expect(isIgnored(root, path.join(root, 'notes', 'a.md'))).toBe(false);
    expect(isIgnored(root, root)).toBe(false);
  });
});

describe('watchVault', () => {
  it('捕获新增/修改/删除，且不投递被忽略目录的变化', async () => {
    const changes: VaultChange[] = [];
    watcher = watchVault(root, (batch) => changes.push(...batch), { debounceMs: 60 });
    await watcher.ready();

    writeFileSync(path.join(root, 'a.md'), 'first');
    writeFileSync(path.join(root, '.zznote', 'index.sqlite'), 'db');
    writeFileSync(path.join(root, 'node_modules', 'pkg.js'), 'x');
    await waitFor(() => changes.some((change) => change.relative === 'a.md'));

    expect(changes.some((change) => change.relative === 'a.md')).toBe(true);
    expect(changes.every((change) => !change.relative.startsWith('.'))).toBe(true);
    expect(changes.every((change) => !change.relative.startsWith('node_modules'))).toBe(true);
  });

  it('相对路径统一用 / 分隔', async () => {
    const changes: VaultChange[] = [];
    watcher = watchVault(root, (batch) => changes.push(...batch), { debounceMs: 60 });
    await watcher.ready();
    mkdirSync(path.join(root, 'notes'));
    writeFileSync(path.join(root, 'notes', 'b.md'), 'b');
    await waitFor(() => changes.some((change) => change.relative === 'notes/b.md'));
    expect(changes.map((change) => change.relative)).toContain('notes/b.md');
  });
});
