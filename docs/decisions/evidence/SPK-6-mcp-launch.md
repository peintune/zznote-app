# SPK-6 证据：两种 MCP 启动方式

日期：2026-11-14。命令：`env -u NODE_OPTIONS node spikes/SPK-6/run.mjs`。宿主注入了 `ELECTRON_RUN_AS_NODE=1` 与 `NODE_OPTIONS`，脚本内显式清理。

## A. `ELECTRON_RUN_AS_NODE=1` 直跑脚本（原始输出）

```
exit=0 stdout行数=1 单帧JSON=true stderr=""
  argv          : ["MacOS/Electron","SPK-6/mcp-stdio.mjs","--mcp","--vault","zz-spike-6/vault"]
  versions      : {"node":"24.22.2","electron":"44.11.3","chrome":"152.0.7977.169"}
  env           : {"ELECTRON_RUN_AS_NODE":"1","ZZNOTE_VAULT":"/tmp/zz-spike-6/vault"}
  require('electron'): throw: Cannot find module 'electron'
Require stack:
- /Users/hekun/work/code/zznote/zznote-app/spikes/SPK-6/mcp-stdio.mjs
  stdout 洁净度 : ✓ 恰好一帧 JSON-RPC，无额外输出
```

结论：stdout **恰好一帧 JSON-RPC、stderr 为空**，argv 保留 `--mcp` / `--vault`，进程内 `process.versions.electron` 仍为 44.11.3（二进制还是 Electron，只是以 Node 模式运行）。`require('electron')` 不可用 —— 符合手册 09「MCP 进程不能访问账号 token」与手册 01「core/index/retrieval 不依赖 Electron」，但也意味着 MCP 侧不能调 `app.getPath()` 等 Electron API，配置只能走 argv / 环境变量 / 直接读文件。

## B. app 模式带 `--mcp`（原始输出）

```
实例1(用户已打开App): exited=false 主窗口日志=true
  stderr 前几行  : ["2026-11-14 20:27:16.139 Electron[59302:91039087] TISFileInterrogator updateSystemInputSources false but old da",
                    "Keyboard Layouts: duplicate keyboard layout identifier -17410.",
                    "Keyboard Layouts: keyboard layout identifier -17410 has been replaced with -28673.", ...]
实例2(--mcp, 同 userData): exited=true exitCode=0
  第二实例是否因单实例锁退出: 是（MCP 进程会直接结束）
  实例2 stderr 前几行: []
```

`apps/desktop/src/main/index.ts:30-33` 是根因：

```ts
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showOrCreate);
  ...
  mainWindow = createMainWindow(distDir);
}
```

即：app 模式下 `--mcp` 仍会创建主窗口；当用户已打开 App 时，MCP 进程作为第二实例直接退出（exit 0），stdio 连接立即断开。Chromium 还向 stderr 输出大量 TIS/键盘布局噪声。

## C. asar 内入口 require（原始输出）

```
Electron RUN_AS_NODE: {"ok":true,"loaded":{"fromAsar":true}}
宿主 Node 对照      : {"ok":false,"error":"Cannot find module '.../app.asar/main.cjs' ..."}
```

Electron 的 Node 运行时 patch 了 fs，可直接 require asar 内文件；普通 Node 不行。所以入口既可以放 `resources/mcp/zznote-mcp.js`（手册 09 现写法），也可以放 `app.asar` 内。

## D. 官方文档摘录（未本机实测的部分）

来源 https://www.electronjs.org/docs/latest/api/environment-variables ，2026-11-14 抓取：

> `ELECTRON_RUN_AS_NODE` — Starts the process as a normal Node.js process. In this mode, you will be able to pass cli options to Node.js as you would when running the normal Node.js executable… **If the `runAsNode` fuse is disabled, `ELECTRON_RUN_AS_NODE` will be ignored.**

> `ELECTRON_NO_ATTACH_CONSOLE` *Windows* — Don't attach to the current console session.

> `ELECTRON_NO_ASAR` — Disables ASAR support. This variable is only supported in forked child processes and spawned child processes that set `ELECTRON_RUN_AS_NODE`.

文档确认了 Windows 有专门的 console 附着行为，但**没有**直接说明 GUI 子系统二进制的 stdout 管道是否可用。本卡在 macOS 上实测，**Windows 与签名公证后的行为未验证**，手册 09 第 24 行的"需验证"仍然成立。

## 未验证

- Windows 上 `ELECTRON_RUN_AS_NODE` 的 stdout 能否被 MCP 客户端 pipe 读到（需 Windows runner）。
- 签名 / 公证之后，`runAsNode` fuse 与系统策略是否影响该启动方式（依赖 REL-01 的证书）。
- 中文路径（Windows + 中文产品名）下的 argv 编码。
- MCP 进程内 `electron-log` 是否会写 stdout（本卡未在该进程初始化 logger）。
