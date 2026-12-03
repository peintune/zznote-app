/** 开发模式：先构建，再用本地 Electron 启动 apps/desktop 这个 app 目录。 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const built = spawnSync(process.execPath, [path.join(root, 'scripts/build.mjs')], {
  cwd: root,
  stdio: 'inherit',
});
if (built.status !== 0) process.exit(built.status ?? 1);

const electron = require('electron');
// Electron 宿主的 ELECTRON_RUN_AS_NODE=1 会让子进程退化成纯 Node 模式。
const childEnv = { ...process.env, ZZNOTE_DEV: '1' };
delete childEnv.ELECTRON_RUN_AS_NODE;

const startedAt = Date.now();
const started = spawnSync(electron, [root], {
  cwd: root,
  stdio: 'inherit',
  env: childEnv,
});
const elapsed = Date.now() - startedAt;

if (started.error) {
  console.error(`[dev] 启动 Electron 失败：${started.error.message}`);
  process.exit(1);
}

/*
  「启动即退出」= 单实例锁没拿到。

  `main/index.ts` 里 `requestSingleInstanceLock()` 为 false 时直接
  `app.quit()`，**不打印任何东西**，退出码还是 0。所以从终端看不出失败。

  这件事必须说出来：否则用户会以为 `pnpm dev` 成功了，转而去点屏幕上
  那个**旧窗口**（本机 `/Applications` 里装着旧版 v2.6.0，产品名一样），
  于是得出「跑了 dev 还是老界面」的结论。

  用「存活时间 < 5 秒」判断，而不是「退出码为 0」——正常关窗口也是 0，
  但那是用户自己关的，不该提示。5 秒足够区分「来不及建窗口」与「用过一阵」。
*/
if (elapsed < 5000) {
  console.warn(
    [
      '',
      '[dev] Electron 在 5 秒内退出，窗口可能没建起来。',
      '最常见的原因：已有同名应用在运行，单实例锁让本次启动直接退出了。',
      '',
      '  · 屏幕上的「知周AI笔记」窗口如果是**旧版本**（v2.6.0），请先关掉它。',
      '    开发版的窗口标题带「（开发版）」后缀，认这个后缀。',
      '  · 或者用隔离的数据目录（不会与已安装版抢锁）：',
      ...(process.platform === 'win32'
        ? ["      $env:ZZNOTE_USER_DATA = Join-Path $env:TEMP 'zznote-dev'", '      pnpm dev']
        : ['      ZZNOTE_USER_DATA=/tmp/zznote-dev pnpm dev']),
      '',
    ].join('\n'),
  );
}
process.exit(started.status ?? 0);
