/**
 * IDX-01 的 Electron 运行时 worker 验收：在 Electron 内置 Node（RUN_AS_NODE）里
 * 启动 build.mjs 打出的真实 worker bundle，走完整 RPC：open → reindex →
 * search → update → search → 删库 → status → search。
 * 由 tests/e2e/index-worker.mjs spawn，结果以单行 JSON 打到 stdout。
 */
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const { DatabaseSync } = require('node:sqlite');
const sqliteProbe = new DatabaseSync(':memory:');
const sqliteVersion = sqliteProbe.prepare('select sqlite_version() as v').get().v;
sqliteProbe.close();

const workerPath = process.argv[2];
const vault = process.argv[3];
const worker = new Worker(workerPath);
const pending = new Map();
const progress = [];
let nextId = 1;

worker.on('message', (message) => {
  if (typeof message !== 'object' || message === null) return;
  if (typeof message.id === 'number' && typeof message.ok === 'boolean') {
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.result);
    else entry.reject(new Error(message.error.code));
    return;
  }
  if (message.event === 'progress') progress.push(message.payload);
});
worker.on('error', (error) => {
  for (const entry of pending.values()) entry.reject(error);
  pending.clear();
});

function call(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout: ${method}`)), 60_000);
    pending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, method, params });
  });
}

async function main() {
  const opened = await call('open', { vaultRoot: vault });
  const done = await call('reindex', {});
  const hits = await call('search', { query: '智慧芽' });

  fs.writeFileSync(path.join(vault, 'note.md'), '# 标题\n\n量子计算与知识图谱。\n');
  await call('updateFile', { relPath: 'note.md' });
  const fresh = await call('search', { query: '量子计算' });
  const stale = await call('search', { query: '智慧芽' });

  fs.rmSync(path.join(vault, '.zznote', 'index.sqlite'), { force: true });
  const rebuilt = await call('status', {});
  const after = await call('search', { query: '量子计算' });
  const status = await call('status', {});

  console.log(
    JSON.stringify({
      tag: 'RESULT',
      versions: {
        node: process.versions.node,
        electron: process.versions.electron,
        sqlite: sqliteVersion,
      },
      opened,
      done,
      hits,
      fresh,
      stale,
      rebuilt,
      after,
      status,
      lastProgress: progress[progress.length - 1] ?? null,
    }),
  );
  await call('close', {});
  await worker.terminate();
}

main().catch((error) => {
  console.log(JSON.stringify({ tag: 'FAILURE', message: String(error && error.message) }));
  void worker.terminate().then(() => process.exit(1));
});
