import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { cleanupTempFiles, isTempFileName, writeFileAtomic } from '../src/atomic-write';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// esbuild 是 desktop 的 devDependency；pnpm 严格布局下根 scripts 解析不到。
const esbuild = createRequire(path.join(root, 'apps/desktop/package.json'))('esbuild') as {
  build(options: Record<string, unknown>): Promise<void>;
};

const CHILD = [
  "const fs = require('node:fs');",
  'const { writeFileAtomic } = require(process.env.ATOMIC_BUNDLE);',
  'writeFileAtomic(process.env.TARGET, "HALF".repeat(1000), {',
  '  onBeforeRename: () => {',
  "    fs.writeFileSync(process.env.MARKER, 'ready');",
  "    process.kill(process.pid, 'SIGKILL');",
  '  },',
  '})',
  '  .then(() => process.exit(0))',
  '  .catch((error) => { console.error(error); process.exit(1); });',
  '',
].join('\n');

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('child process timeout');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('writeFileAtomic', () => {
  it('正常写入后不留临时文件', async () => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'zz-atomic-'));
    try {
      const target = path.join(work, 'note.md');
      await writeFileAtomic(target, '# hello\n');
      await writeFileAtomic(target, '# updated\n');
      expect(readFileSync(target, 'utf8')).toBe('# updated\n');
      expect(readdirSync(work).filter(isTempFileName)).toHaveLength(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rename 前抛错时清理临时文件，目标保持不变', async () => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'zz-atomic-'));
    try {
      const target = path.join(work, 'note.md');
      writeFileSync(target, 'original');
      await expect(
        writeFileAtomic(target, 'new', {
          onBeforeRename: () => {
            throw new Error('simulated failure');
          },
        }),
      ).rejects.toThrow('simulated failure');
      expect(readFileSync(target, 'utf8')).toBe('original');
      expect(readdirSync(work).filter(isTempFileName)).toHaveLength(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe('验收 3：写入过程中被 kill 不产生半截文件', () => {
  it('SIGKILL 落在 fsync 之后、rename 之前，目标仍完整且只留可清理的临时文件', async () => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'zz-crash-'));
    try {
      const bundle = path.join(work, 'atomic.cjs');
      await esbuild.build({
        entryPoints: [path.join(root, 'packages/core/src/atomic-write.ts')],
        outfile: bundle,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        logLevel: 'silent',
      });

      const target = path.join(work, 'note.md');
      const original = '# 完整内容\n'.repeat(200);
      writeFileSync(target, original);
      const marker = path.join(work, 'ready.flag');
      const child = path.join(work, 'child.cjs');
      writeFileSync(child, CHILD);

      const env: Record<string, string | undefined> = {
        ...process.env,
        ATOMIC_BUNDLE: bundle,
        TARGET: target,
        MARKER: marker,
      };
      delete env.NODE_OPTIONS;
      delete env.ELECTRON_RUN_AS_NODE;
      const proc = spawn(process.execPath, [child], { env, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      proc.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      const exitSignal = new Promise<string | null>((resolve) =>
        proc.on('exit', (_code, signal) => resolve(signal)),
      );

      await waitFor(() => existsSync(marker), 15000);
      expect(await exitSignal).toBe('SIGKILL');
      expect(stderr).toBe('');
      expect(readFileSync(target, 'utf8')).toBe(original);
      expect(readdirSync(work).filter(isTempFileName)).toHaveLength(1);

      // 崩溃后由应用启动流程清理残留；用户文件不受影响。
      expect(await cleanupTempFiles(work)).toBe(1);
      expect(readdirSync(work).filter(isTempFileName)).toHaveLength(0);
      expect(readFileSync(target, 'utf8')).toBe(original);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 30000);
});
