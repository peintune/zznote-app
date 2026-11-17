# 0003 M0-02 Electron 壳与安全基线实现取舍

- 状态：已接受
- 日期：2026-11-14
- 关联：任务卡 M0-02、docs/handbook/01-architecture.md / 02-conventions.md / 03-storage.md / 13-legacy.md、ADR 0002

## 背景

M0-01 交付的骨架里 `pnpm dev` 只做环境自检。M0-02 要交付可启动的 Electron 主窗口、类型化 IPC、`zznote-file://` 协议、CSP、导航拦截、日志、单实例、托盘，并让三条安全验收在 Playwright `_electron` 里真实跑通。手册给了安全基线和进程模型，但没有规定协议 URL 的形状、构建方式、端到端测试的启动方式，这些按"最小、安全、可测试"决定。旧版 S2/S3 的事故（Node 集成、任意路径 IPC、任意外链）是本卡的对照面。

## 决定

1. **Electron 44.11.3（registry 最新 44.x），内置 Node 24.22.2 / Chrome 152**。实测后把 `@types/node` 从 22.x 升到 24.19.2，与运行时主版本一致（落实 ADR 0002 的遗留项）。`packageManager` 仍固定 pnpm 12.18.0。
2. **pnpm 12 的构建脚本策略显式登记**在 `pnpm-workspace.yaml` 的 `allowBuilds`：`electron: true`（下载二进制）、`esbuild: true`、`playwright: false`（E2E 只用 `_electron` 驱动应用自带 Electron，不下载 Playwright 浏览器）。不显式登记时 `pnpm add` 会报 `ERR_PNPM_IGNORED_BUILDS`，干净克隆也拿不到 Electron 二进制。
3. **最小构建用 esbuild**：`src/main` 与 `src/preload` 编译成 CJS（sandbox preload 必须是 CJS），`src/renderer/app.ts` 编译成 IIFE，静态 HTML/CSS 复制。产物在 `apps/desktop/dist/`，`package.json` 的 `main` 指向它；`pnpm dev` = 构建 + `electron .`。不引入 Vite——那是 UI-01 引入 Vue 应用外壳时的事，手册 01 的目标架构不改。
4. **协议按 host 分区**：`zznote-file://app/<路径>` 服务构建产物里的只读静态资源，`zznote-file://vault/<路径>` 才访问笔记库。默认没有登记笔记库时 vault 请求一律 403。这样应用入口和笔记库文件走同一个协议，不需要 `file://`。
5. **三重路径守卫**（`protocol.ts`）：① URL 解析前拒绝 `..`、`%2e`、`%2f`、`%5c`（WHATWG URL 会规范化 `..`，编码斜杠会绕过规范化，所以必须在原始字符串上拦截）；② `path.resolve` 后做根前缀检查；③ realpath 之后再做一次前缀检查，拒绝符号链接逃逸。越界统一 403，文件不存在才 404。CSP 由协议响应头下发，在手册 01 的基线值上额外收紧 `object-src` / `base-uri` / `form-action`。
6. **IPC 契约单一登记表**：`packages/shared/src/ipc.ts` 用 zod 定义 `{ channel, input, output }`，`errors.ts` 登记 5 个错误码与 `ZzError`，`preload-api.ts` 定义 `window.zz`。preload 只暴露两个类型化方法、只转发登记过的通道；主进程按契约校验入参与出参，错误统一返回 `{ ok:false, error:{ code, message } }`，不抛异常到 renderer。
7. **renderer 与主进程分层类型检查**：根 `tsconfig.json` 排除 renderer 目录（纯 Node 包不该看到 DOM），`apps/desktop/tsconfig.json` 给 renderer 加 DOM；`scripts/check-types.mjs` 跑两个 project，`pnpm check` 仍保持六步。
8. **E2E 用独立临时 userData 与临时笔记库**（`apps/desktop/tests/e2e/security.mjs`），通过环境变量注入；除了三条验收，还验证合法的 vault 文件可读、符号链接逃逸被拒。托盘在 E2E 下跳过（无菜单栏环境），其余行为不变。
9. **两个宿主环境陷阱**：启动 Electron 前必须删除环境变量 `ELECTRON_RUN_AS_NODE`（WorkBuddy / VS Code 等 Electron 宿主会把它设成 1，继承后 Electron 以纯 Node 模式运行，主进程 `require('electron')` 会拿到 npm 包导出的路径字符串）；测试进程额外传 `--no-sandbox --disable-gpu --disable-dev-shm-usage`，因为 npm 分发的 Electron 未签名且宿主限制 Chromium 自身沙箱。**这两个开关只作用于测试启动，应用配置仍是 `sandbox:true`，验收 1 直接验证 renderer 拿不到 Node / Electron。**
10. **托盘与文案**：mac 用 `nativeImage.createFromNamedImage('NSActionTemplate')` 系统模板图，避免打包资源依赖；所有界面中文（含托盘菜单）集中在 `src/renderer/i18n/zh-CN.ts`，主进程与 renderer 共用。日志用 electron-log 的 `log.scope('main')`，落 userData/logs，只记事件不记路径与正文。

## 备选方案

- **`loadFile` 加载应用入口**：会用 `file://`，与安全基线第 5 条冲突；自定义协议统一处理更干净。
- **把 `..` 交给 WHATWG URL 规范化**：实测 `zznote-file://vault/%2e%2e/outside.txt` 被规范化成 `vault/outside.txt`，看起来"没逃出去"，但 `..%2F` 这类编码会绕过规范化、解码后产生真实越界，所以不能只依赖 URL 解析器。
- **主进程/preload 直接写 JS**：违反 AGENTS.md 的 TypeScript strict 要求；esbuild 编译成本很低。
- **托盘用自绘 PNG 资源**：需要引入图标文件与打包路径处理，M0-03 才做打包，先用系统模板图。
- **E2E 里注入 pasteguana 式的完整 harness**：它 stub 的是剪贴板、托盘、支付等本卡还不存在的模块，移植过来只是负担；等 PLT-02 / AI-01 接入后再按 02 的要求补模拟平台与模拟 AI 服务。
- **批准所有依赖的构建脚本**：会让 `pnpm i` 下载几百 MB Playwright 浏览器，且扩大供应链执行面；改为逐个白名单。

## 证据

本机实测（2026-11-14，macOS arm64 / 宿主 Node 22.22.2 / Electron 内置 Node 24.22.2）：

- `pnpm i && pnpm check && pnpm test`：check 六步全通过（dependency-cruiser `57 modules, 86 dependencies cruised`、密钥扫描 107 文件、50 个源码文件行数合规），Vitest **14 文件 / 39 测试**通过。
- `pnpm test:e2e` 三项验收全部通过：
  1. `window.require` / `window.process` / `window.ipcRenderer` 都是 `undefined`；
  2. `window.zz.app.echo({ message: 123 })` 返回 `ZZ_INVALID_INPUT`，合法调用与 `app.getInfo` 正常返回；
  3. `zznote-file://vault/..%2Foutside.txt` 与符号链接 `escape-link.txt` 都返回 403，合法 `note.md` 返回 200。
- 环境陷阱排查：`ELECTRON_RUN_AS_NODE=1` 时 `electron --version` 输出的是 Node 版本 `v24.22.2`，主进程报 `Cannot read properties of undefined (reading 'registerSchemesAsPrivileged')`；清除后启动日志出现「主窗口已创建」。Chromium 沙箱失败信息为 `sandbox initialization failed: Operation not permitted`，加测试开关后窗口与 renderer 正常。
- `pnpm peers check` 无冲突；`pnpm exec tsc -v` = 6.0.3。

依赖许可证与维护状态（读取 `node_modules/<pkg>/package.json` 的 `license` + `npm view <pkg> time.modified` 实测）：

| 包 | 版本 | 许可证 | 最近发布 | 理由 |
|---|---|---|---|---|
| electron | 44.11.3 | MIT | 2026-11-13 | 手册指定与 pasteguana 同大版本，内置 `node:sqlite` 所需的 Node 24 |
| zod | 4.6.7 | MIT | 2026-10-12 | IPC 入参/出参校验，01 指定 |
| electron-log | 5.4.4 | MIT | 2026-05-14 | 主进程日志，01 指定 |
| playwright | 1.65.0 | Apache-2.0 | 2026-11-14 | `_electron` 端到端驱动，02 指定 |
| esbuild | 0.28.2 | MIT | 2026-08-08 | 最小构建，01 允许 tsup/esbuild |

全部允许商用、近一年内有发布，没有私有源依赖。`tests/workspace.test.ts` 增加了外部依赖白名单，新增依赖必须同步更新并写 ADR（规则 16）。

## 影响

- 手册 01 的安全基线第 2 条（CSP 实际值）与第 5 条（协议分区与守卫）已按实现更新；AGENTS.md 第 3 节标记 `test:e2e` 可用、`pnpm dev` 为真实启动；README 状态已更新。
- 新增登记表：IPC 通道在 `packages/shared/src/ipc.ts`，错误码在 `packages/shared/src/errors.ts`。M0-02 未新增用户可见设置项、遥测事件；窗口位置存 `userData/window-state.json`（原子写入）。
- 后续卡需要处理：
  - **M0-03**：CI 固定 gitleaks 版本并验证 CLI 参数；签名/公证后复测 E2E 是否还需要 `--no-sandbox`；打包时把 `dist/` 与 electron 二进制打进 asar。
  - **CORE-01**：实现真正的 `core.resolveInVault()` 与"打开/切换笔记库"，替换本卡的 `ZZNOTE_VAULT_ROOT` 注入口。
  - **UI-01**：引入 Vite + Vue 替换最小静态页面，扩展 i18n 文案表。
  - **PLT-02 / AI-01**：按 02 的要求给 E2E 补模拟平台服务和模拟 AI 服务。
  - 各功能卡：新增 IPC 通道时同步扩展 `IpcContracts`、`ZzBridge` 与主进程 `dispatch`，并补契约测试。
