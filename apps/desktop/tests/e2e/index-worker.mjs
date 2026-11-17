/**
 * IDX-01 验收：用 Electron 内置 Node 启动真实索引 worker bundle。
 * 独立临时笔记库，不触碰用户数据；宿主注入的 NODE_OPTIONS 会干扰子进程。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');
const harness = path.join(desktopRoot, 'tests/e2e/index-worker-harness.cjs');
const workerBundle = path.join(desktopRoot, 'dist/workers/index-worker.cjs');

assert.equal(existsSync(workerBundle), true, '先运行 pnpm build 生成 worker bundle');

const work = mkdtempSync(path.join(os.tmpdir(), 'zznote-index-e2e-'));
const vault = path.join(work, 'vault');
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, 'note.md'), '# 标题\n\n智慧芽专利检索系统支持 BM25 与 FTS5。\n');

const childEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
delete childEnv.NODE_OPTIONS;

try {
  const run = spawnSync(electronPath, [harness, workerBundle, vault], {
    cwd: desktopRoot,
    env: childEnv,
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (run.status !== 0) {
    console.error(run.stdout);
    console.error(run.stderr);
    assert.equal(run.status, 0, 'Electron worker 验收进程失败');
  }
  const line = run.stdout
    .split('\n')
    .filter((item) => item.trim().startsWith('{'))
    .find((item) => item.includes('"tag"'));
  assert.ok(line, `未拿到 worker 输出：${run.stdout}`);
  const result = JSON.parse(line);
  assert.equal(result.tag, 'RESULT', result.message);

  assert.ok(result.versions.electron, '必须在 Electron 内置 Node 里运行');
  assert.match(result.versions.sqlite, /^3\./);
  assert.equal(result.status.journalMode, 'wal');
  assert.equal(result.opened.files, 0, 'open 只建库，全量建索引由 reindex 完成');
  assert.equal(result.done.phase, 'done');
  assert.equal(result.done.indexed, 1);
  assert.equal(result.hits[0].path, 'note.md');
  assert.equal(result.fresh[0].path, 'note.md', '修改后能搜到新内容');
  assert.equal(result.stale.length, 0, '旧块从 FTS 里删干净');
  assert.equal(result.rebuilt.rebuilt, true, '删掉 index.sqlite 后自动重建');
  assert.equal(result.rebuilt.files, 1);
  assert.equal(result.after[0].path, 'note.md', '重建后内容可检索');
  assert.equal(result.lastProgress.phase, 'done');
  assert.equal(existsSync(path.join(vault, '.zznote', 'index.sqlite')), true);
  console.log(
    `[e2e] ✅ Electron ${result.versions.electron} / Node ${result.versions.node} / SQLite ${result.versions.sqlite} 索引 worker 全链路通过`,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
