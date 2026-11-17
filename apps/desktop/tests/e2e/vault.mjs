/**
 * CORE-01 验收：路径守卫、外部修改冲突、笔记库 IPC 接线与协议联动。
 * 和 M0-02 一样使用独立临时 userData 与临时笔记库（02-conventions.md）。
 */
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = require('electron');

const work = mkdtempSync(path.join(os.tmpdir(), 'zznote-vault-e2e-'));
const userData = path.join(work, 'userData');
const vault = path.join(work, 'vault');
mkdirSync(userData, { recursive: true });
mkdirSync(vault, { recursive: true });
writeFileSync(path.join(vault, 'note.md'), '# hello\n');
writeFileSync(path.join(work, 'outside.txt'), 'outside vault\n');
symlinkSync(path.join(work, 'outside.txt'), path.join(vault, 'escape-link.txt'));

// Electron 宿主会继承 ELECTRON_RUN_AS_NODE=1，必须清掉（ADR 0003）。
const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;

let app;
try {
  app = await electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    cwd: desktopRoot,
    env: {
      ...childEnv,
      ZZNOTE_E2E: '1',
      ZZNOTE_USER_DATA: userData,
      ZZNOTE_VAULT_ROOT: vault,
    },
  });

  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => typeof globalThis.zz === 'object');

  // 1. 环境变量注入的笔记库被注册表接管。
  const list = await page.evaluate(() => globalThis.zz.vault.list({}));
  assert.equal(list.ok, true);
  assert.equal(list.data.vaults.length, 1);
  assert.equal(list.data.vaults[0].active, true);
  const firstId = list.data.vaults[0].id;

  // 2. 验收 1：路径穿越与符号链接逃逸都被 IPC 拒绝。
  for (const relPath of ['../outside.txt', 'escape-link.txt']) {
    const rejected = await page.evaluate(
      (target) => globalThis.zz.vault.readFile({ relPath: target }),
      relPath,
    );
    assert.equal(rejected.ok, false, `应拒绝 ${relPath}`);
    assert.equal(rejected.error.code, 'ZZ_PATH_OUTSIDE_VAULT');
  }
  const invalid = await page.evaluate(() => globalThis.zz.vault.readFile({ relPath: 123 }));
  assert.equal(invalid.error.code, 'ZZ_INVALID_INPUT');
  console.log('[e2e] ✅ 路径穿越、符号链接逃逸与非法入参均被拒绝');

  // 3. 验收 2：外部修改文件后保存提示冲突，文件不被静默覆盖。
  const read = await page.evaluate(() => globalThis.zz.vault.readFile({ relPath: 'note.md' }));
  assert.equal(read.ok, true);
  assert.equal(read.data.content, '# hello\n');
  writeFileSync(path.join(vault, 'note.md'), '# changed outside\n');
  const conflict = await page.evaluate(
    (expected) =>
      globalThis.zz.vault.writeFile({ relPath: 'note.md', content: '# mine\n', expected }),
    read.data.version,
  );
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error.code, 'ZZ_EXTERNAL_CONFLICT');
  assert.equal(readFileSync(path.join(vault, 'note.md'), 'utf8'), '# changed outside\n');
  const forced = await page.evaluate(
    (expected) =>
      globalThis.zz.vault.writeFile({
        relPath: 'note.md',
        content: '# mine\n',
        expected,
        force: true,
      }),
    read.data.version,
  );
  assert.equal(forced.ok, true);
  assert.equal(readFileSync(path.join(vault, 'note.md'), 'utf8'), '# mine\n');
  console.log('[e2e] ✅ 外部修改后保存返回 ZZ_EXTERNAL_CONFLICT，覆盖需显式确认');

  // 4. 新建文件可通过 zznote-file:// 读取；删除走回收站兜底。
  const created = await page.evaluate(() =>
    globalThis.zz.vault.writeFile({ relPath: 'new.md', content: '# new\n', expected: null }),
  );
  assert.equal(created.ok, true);
  const status = await app.evaluate(
    async ({ net }) => (await net.fetch('zznote-file://vault/new.md')).status,
  );
  assert.equal(status, 200);
  const deleted = await page.evaluate(() => globalThis.zz.vault.deleteFile({ relPath: 'new.md' }));
  assert.equal(deleted.ok, true);
  assert.equal(existsSync(path.join(vault, 'new.md')), false);
  assert.equal(readdirSync(path.join(vault, '.zznote', 'trash')).length, 1);
  console.log('[e2e] ✅ 新建文件协议可读，删除进入 .zznote/trash/ 而非永久删除');

  // 5. 多笔记库 create / use / close，协议根随之切换。
  const secondRoot = path.join(work, 'vault-2');
  const created2 = await page.evaluate(
    (root) => globalThis.zz.vault.create({ root, name: '第二个' }),
    secondRoot,
  );
  assert.equal(created2.ok, true);
  assert.equal(existsSync(path.join(secondRoot, '.zznote')), true);
  const list2 = await page.evaluate(() => globalThis.zz.vault.list({}));
  assert.equal(list2.data.vaults.length, 2);
  const used = await page.evaluate((id) => globalThis.zz.vault.use({ id }), firstId);
  assert.equal(used.ok, true);
  const switched = await app.evaluate(
    async ({ net }) => (await net.fetch('zznote-file://vault/note.md')).status,
  );
  assert.equal(switched, 200);
  const closed = await page.evaluate((id) => globalThis.zz.vault.close({ id }), created2.data.id);
  assert.equal(closed.ok, true);
  assert.equal(closed.data.vaults.length, 1);
  console.log('[e2e] ✅ 多笔记库切换与协议根目录联动');

  // IDX-01 接线：主进程在激活笔记库后自动启动索引 worker 并建库。
  const indexDb = path.join(vault, '.zznote', 'index.sqlite');
  const deadline = Date.now() + 8_000;
  while (!existsSync(indexDb) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(existsSync(indexDb), true, '索引服务应自动创建 .zznote/index.sqlite');
  console.log('[e2e] ✅ 主进程索引服务自动启动并创建 .zznote/index.sqlite');

  console.log('[e2e] CORE-01 端到端验收全部通过');
} finally {
  if (app) await app.close();
  rmSync(work, { recursive: true, force: true });
}
