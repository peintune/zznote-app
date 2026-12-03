# 01 架构

## 仓库结构（pnpm monorepo）

```
zznote-app/
├─ AGENTS.md / CLAUDE.md          Agent 总规则（CLAUDE.md 指向它）
├─ docs/
│  ├─ handbook/                   本手册
│  ├─ STATUS.md                   任务看板
│  └─ decisions/                  架构决策记录（ADR），一个决定一个文件：NNNN-标题.md
├─ apps/
│  └─ desktop/                    Electron 应用
│     ├─ src/main/                主进程：窗口、菜单、托盘、协议、IPC 注册、更新、平台接入
│     ├─ src/preload/             contextBridge，只暴露类型化的白名单 API
│     ├─ src/workers/             worker_threads：索引库、导入、检索
│     ├─ src/mcp/                 MCP Server 入口（独立进程）
│     ├─ src/renderer/            Vue3 界面（Vite）
│     ├─ resources/               图标、内置模板
│     ├─ electron-builder.json
│     └─ tests/e2e/               Playwright for Electron
├─ packages/
│  ├─ shared/                     类型、IPC 契约（zod schema）、错误码、工具函数
│  ├─ core/                       笔记库模型：路径安全、frontmatter、链接解析、文件操作；纯 Node，不依赖 Electron
│  ├─ index/                      SQLite 索引：schema、分词、FTS5、增量更新
│  ├─ retrieval/                  BM25 检索、SAG2 深度检索、评测工具
│  ├─ editor/                     Tiptap 扩展、Markdown 序列化、编辑器 Vue 组件
│  ├─ preview/                    各文件类型的预览组件
│  ├─ importers/                  各来源的导入器
│  ├─ exporters/                  导出器
│  ├─ ai/                         AI 调用层（移植 pasteguana）、Prompt 注册表、AI 任务队列
│  ├─ mcp/                        MCP 工具定义和实现（复用 core/index/retrieval）
│  └─ platform/                   账号、遥测、授权、额度（移植 pasteguana + runjam_web SDK）
├─ scripts/                       check、package-security、prepare-release、release.sh
├─ eval/                          检索评测集和脚本
└─ .github/workflows/             CI（从 pasteguana build.yml 改）
```

依赖方向（单向，禁止反向 import）：

```
shared ← core ← index ← retrieval ← mcp
                 ↑          ↑
            importers      ai
apps/desktop 可以依赖所有包；renderer 只能依赖 shared/editor/preview 以及 preload 暴露的 API
```

在 `scripts/check` 里用 dependency-cruiser 或 eslint `import/no-restricted-paths` 强制检查依赖方向。

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 语言 | TypeScript 严格模式（全部包） | 旧代码是 JS 加零散 TS |
| 运行时 | Node ≥ 22.13；Electron 用和 pasteguana 相同的大版本（当前 44.x） | 需要 `node:sqlite` 和 FTS5 |
| 包管理 | pnpm workspace | |
| 构建 | 主进程、preload、worker 用 tsup/esbuild；renderer 用 Vite | 可以选用 electron-vite，选了要写 ADR |
| 界面 | Vue 3 + Pinia + vue-router（hash 模式）+ Tailwind | 沿用旧技术栈，便于复用旧组件 |
| 编辑器 | Tiptap 3 + `@tiptap/markdown`（或自写 remark 序列化），源码模式用 CodeMirror 6 | 见 04；**不再依赖 Tiptap Pro 私有源** |
| 数据库 | `node:sqlite`（零原生依赖）+ FTS5，放在 worker 线程 | pasteguana 已验证可用 |
| 校验 | zod（IPC 入参、配置、frontmatter） | |
| 测试 | Vitest（单元测试）、Playwright `_electron`（端到端） | |
| 打包 | electron-builder | 删除 forge |
| MCP | `@modelcontextprotocol/sdk` | 见 09 |

## 进程模型

```
┌────────────────────── Electron 主进程 ──────────────────────┐
│ 窗口管理 · 菜单/托盘/快捷键 · zznote-file:// 协议 · IPC 网关  │
│ 平台接入（账号/遥测/授权）· 密钥（safeStorage）· AI 网络请求    │
│ 文件监听（chokidar）→ 索引 worker                             │
└──────┬─────────────────┬───────────────────┬─────────────────┘
       │ contextBridge   │ MessagePort RPC   │ spawn（stdio）
┌──────▼──────┐  ┌───────▼────────┐  ┌───────▼──────────────────┐
│ renderer    │  │ index worker   │  │ MCP 进程                  │
│ Vue 界面    │  │ SQLite/FTS5    │  │ ELECTRON_RUN_AS_NODE=1    │
│ 沙箱模式    │  │ 增量索引       │  │ 用 WAL 模式只读打开索引库  │
│ 无 Node     │  │ 导入/检索任务  │  │ 写操作直接写笔记库文件     │
└─────────────┘  └────────────────┘  └──────────────────────────┘
```

- **renderer 永远拿不到 Node**。所有文件、网络、密钥操作都通过 preload 白名单 API 交给主进程。
- **数据库只在 worker 里**，照搬 pasteguana `lib/history-worker.js` + `history-client.js` 的"消息 ID + RPC"模式，主进程不做同步 IO 重活。
- **AI 请求在主进程发**（Key 不进 renderer）。流式结果通过 `webContents.send` 推给 renderer，每个请求有 requestId，可以取消。
- MCP 进程和 App 是否在运行无关：它直接读索引库（SQLite WAL 模式支持多个读者），写笔记时直接写文件，App 的文件监听会感知变化并重建索引。App 没运行时，MCP 进程自己做一次增量索引（加文件锁，避免两个写者）。

## IPC 契约

- 所有通道定义在 `packages/shared/src/ipc.ts`：`{ channel, input: zodSchema, output: zodSchema }`。
- preload 按契约生成 `window.zz.<domain>.<method>()`，**不暴露** `ipcRenderer`、`shell` 或任何原始对象。
- 主进程注册处理器时统一做三件事：按 schema 校验入参，路径参数通过 `core.resolveInVault()` 校验，错误统一转成 `{ code, message }`。
- 按领域划分：`vault.*`（文件操作）、`index.*`（搜索）、`ai.*`、`import.*`、`export.*`、`platform.*`、`settings.*`、`app.*`。
- `assistant.window` 打开或收起独立 AI 助手，或请求主窗口打开引用、笔记库和 AI 设置。`assistant.navigate` 由主进程发往主窗口，preload 校验并暂存导航事件，待工作台恢复后处理。`capture.state` 提供快速记录快捷键、开关和注册状态。
- `assistant.getShortcut` 和 `assistant.setShortcut` 读写全局快捷键。主进程在 `userData/assistant-shortcut.json` 保存组合及开关，改键后通过 `assistant.shortcutChanged` 同步独立窗口中的提示和注册状态。

## 安全基线（不满足就不能合并）

1. BrowserWindow：`contextIsolation:true`、`sandbox:true`、`nodeIntegration:false`、`webSecurity:true`；不允许出现 `allowRunningInsecureContent`。
2. CSP：`default-src 'self' zznote-file:; script-src 'self'; connect-src 'self'; img-src 'self' zznote-file: data: blob: https:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'`。后三条是 M0-02 额外收紧的，由 `zznote-file://` 的响应头下发。第三方脚本一律不加载。**旧版的 51.la 统计要删掉**，遥测只在主进程走平台 SDK。
3. 导航：`will-navigate` 只允许应用内地址；`setWindowOpenHandler` 统一拒绝；需要打开外链时，只允许 `http(s):`/`mailto:` 交给 `shell.openExternal`。
4. 文件访问：所有路径必须落在已登记的笔记库根目录内（`realpath` 之后检查前缀，拒绝符号链接逃逸）。删除走 `shell.trashItem`。`shell.openPath` 只允许笔记库内的文件，而且可执行文件（.exe/.app/.sh/.bat/.command 等）要先弹确认。
5. 本地文件用自定义协议 `zznote-file://` 提供（`protocol.handle`，带路径校验），**不使用** `file://` 也不关 webSecurity。URL 按 host 分区：`zznote-file://app/<路径>` 是应用自带的只读静态资源，`zznote-file://vault/<路径>` 才是笔记库文件（必须先登记笔记库根目录）。守卫在 URL 解析前拒绝 `..` 以及 `%2e` / `%2f` / `%5c` 编码形式，解析后再做前缀检查和 realpath 检查（拒绝符号链接逃逸），越界一律返回 403。M0-02 的 vault 根目录只留了环境变量注入口，笔记库的选择与切换由 CORE-01 实现。
6. 不可信内容（HTML 预览、导入的 HTML、AI 输出）在渲染前一律过 DOMPurify。HTML 预览见 05，单独开沙箱。
7. 密钥（会话 token、自备 AI Key）用 `safeStorage` 加密存储，照搬 pasteguana `lib/account.js` 和 `ai-settings.js`。
8. 打包时运行 `scripts/package-security.cjs`（照搬 pasteguana），在 asar 里发现私钥、.env 或测试目录就中止构建。
9. 仓库不允许出现任何 token，CI 里跑 gitleaks。

## 应用数据位置

| 内容 | 位置 |
|---|---|
| 笔记库（用户数据） | 用户自己选的目录，可以有多个 |
| 每个笔记库的元数据 | `<笔记库>/.zznote/`：`index.sqlite`、`history/`、`trash/`、`config.json` |
| 全局设置、账号、遥测队列 | `app.getPath('userData')` |
| 日志 | electron-log，放 userData/logs，轮转，**不记录笔记正文** |
