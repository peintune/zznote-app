# 0010 SPK-6 MCP 启动：只用 `ELECTRON_RUN_AS_NODE` 直跑脚本，放弃 app 模式 `--mcp`

- 状态：已接受
- 日期：2026-11-14
- 关联：M0-04 / SPK-6，手册 `09-mcp.md` 第 7–24 行、`01-architecture.md` 进程模型、12 的 MCP-01 / REL-01

## 背景

手册 09 给了两种 MCP 启动方式「二选一，写 ADR」：(a) 打包后的 Electron 二进制带 `--mcp` 参数，主进程检测到就不建窗口直接跑 MCP Server；(b) `ELECTRON_RUN_AS_NODE=1` 直接执行 mcp 脚本。手册还标注「**需验证**：macOS 签名和公证之后这种调用方式能否正常工作，Windows 路径中有中文时是否有问题」。

现有 M0-02 主进程 `apps/desktop/src/main/index.ts:30-33` 无条件调用 `app.requestSingleInstanceLock()`，失败即 `app.quit()`，并在 `whenReady()` 里创建主窗口 —— 这直接影响方案 (a)。

## 决定

1. **采用方案 (b)**：`ELECTRON_RUN_AS_NODE=1 <App 二进制> <resources/mcp/zznote-mcp.js> --vault <路径>`。实测 stdout 恰好一帧 JSON-RPC、stderr 为空、argv 完整保留、`process.versions` 仍是 Electron 44 / Node 24.22.2，符合 stdio 传输要求。
2. **放弃方案 (a)**：app 模式 `--mcp` 仍会创建主窗口；当用户已打开 App 时，MCP 进程作为第二实例被 `requestSingleInstanceLock()` 直接 `app.quit()`（实测 exit 0），stdio 连接立即断开。要救活它就得给主进程加锁分支、跳过窗口创建、隔离 Chromium 日志，复杂度与风险都高于方案 (b)。
3. **MCP 进程不得 `require('electron')`**：实测该模式下抛 `Cannot find module 'electron'`，本来也符合手册 01「core/index/retrieval 不依赖 Electron」与手册 09「MCP 进程不能访问 token 明文」。配置（笔记库路径、范围白名单、日志开关）只能经 argv / 环境变量 / 直接读 `config.json` 获得；不要依赖 `app.getPath()`。
4. **入口可以放在 asar 内**（实测 Electron 的 Node 运行时能直接 `require('<app.asar>/main.cjs')`，普通 Node 不能），但优先采用手册 09 现写的 `resources/mcp/zznote-mcp.js` 独立文件，便于调试与签名校验。
5. **App 启动侧必须清理环境变量**：本会话宿主（WorkBuddy 自己也是 Electron 应用）会注入 `ELECTRON_RUN_AS_NODE=1`，M0-02 已在 `pnpm dev` 与 E2E 里清除；MCP 客户端配置里则必须显式设置它。两者不能混。
6. **打包必须保持 `runAsNode` fuse 开启**：Electron 官方文档明确「If the `runAsNode` fuse is disabled, `ELECTRON_RUN_AS_NODE` will be ignored」。M0-03 的 `electron-builder.json` 没有改 fuse，REL-01 接入签名/加固时不得顺手关掉这个 fuse，否则 MCP 全线失效。
7. **手册 09 第 24 行的「需验证」不关闭**：macOS 签名公证后、Windows 中文路径、Windows GUI 子系统的 stdout 管道行为，本机均无法实测，继续作为 REL-01 / MCP-01 的验收项。

## 备选方案

| 方案 | 结果 |
|---|---|
| app 模式 `--mcp`（主进程分支） | 会创建窗口；单实例锁导致第二实例立即退出；stderr 有 TIS/键盘布局噪声；需要改主进程锁逻辑 |
| 随包附带独立 Node 运行时 | 用户不用装 Node 的优势没了，安装包还要多带一份二进制 |
| MCP over HTTP（v3.1 的可选传输） | 手册已列为后续版本，不解决 v3.0 的 stdio 接入 |

## 证据

完整输出见 [`evidence/SPK-6-mcp-launch.md`](evidence/SPK-6-mcp-launch.md)。

- **A**：`ELECTRON_RUN_AS_NODE=1` 直跑 → `exit=0 stdout行数=1 单帧JSON=true stderr=""`；argv = `[Electron, mcp-stdio.mjs, --mcp, --vault, <path>]`；versions `{node:24.22.2, electron:44.11.3, chrome:152.0.7977.169}`；`require('electron')` → `Cannot find module 'electron'`。
- **B**：app 模式 → 实例 1 存活且日志有「主窗口已创建」；实例 2（`--mcp`、同 `userData`）`exited=true exitCode=0`。stderr 前几行是 Chromium 的 `TISFileInterrogator...` / `Keyboard Layouts: ...`。
- **C**：`Electron RUN_AS_NODE: {"ok":true,"loaded":{"fromAsar":true}}`；宿主 Node 对照 `Cannot find module '.../app.asar/main.cjs'`。
- **D**：Electron 官方环境变量文档（2026-11-14 抓取）关于 `ELECTRON_RUN_AS_NODE`、`runAsNode` fuse、`ELECTRON_NO_ATTACH_CONSOLE`（Windows）、`ELECTRON_NO_ASAR` 的原文摘录见证据文件。

## 影响

**对手册 `09-mcp.md` 第 7–24 行的修改建议**（本卡范围不含手册，留给 MCP-01 落地时执行）：删掉「或者 `ELECTRON_RUN_AS_NODE=1` 直接执行 mcp 脚本，二选一，写 ADR」的不确定性，明确只保留后者；`args` 示例改成指向 `resources/mcp/zznote-mcp.js`（即 `["<mcp.js 路径>", "--vault", "..."]`，`--mcp` 参数不再需要）；补三条约束：MCP 进程不 require electron、App 启动侧清理 `ELECTRON_RUN_AS_NODE`、打包保持 `runAsNode` fuse。第 24 行的「需验证」保留，但把范围收窄为「签名公证后 + Windows 中文路径 + Windows stdout 管道」。

**对其他卡**：MCP-01 的验收要新增「App 正在运行时 MCP 仍可连接」（方案 b 天然满足，需写成回归测试）、「Windows + 中文路径冒烟」；REL-01 接入签名/公证后要复跑本卡脚本；`01-architecture.md` 的进程模型里把 MCP 进程标为「Electron 二进制以 Node 模式运行，无 Chromium、无窗口、无 electron 模块」。

## 遗留与风险

- **未验证**：Windows 上 GUI 子系统二进制的 stdout 能否被 MCP 客户端 pipe 读到（Electron 文档只说明有 `ELECTRON_NO_ATTACH_CONSOLE`，未直接回答）；签名公证后系统策略是否限制 `ELECTRON_RUN_AS_NODE`；中文路径的 argv 编码；MCP 进程里初始化 `electron-log` 是否污染 stdout（本卡未初始化 logger，实现时应显式禁止在该进程写 stdout）。
- 宿主注入 `ELECTRON_RUN_AS_NODE=1` 是本机特有的坑（M0-02 已踩过一次），写进 MCP-01 的排障清单。
