# AGENTS.md — 知周AI笔记（zznote-app）

本文件是所有开发 Agent（Claude Code、Codex、Cursor 等）的总规则，`CLAUDE.md` 指向本文件。
**开工前必读**：本文件 → `docs/handbook/README.md` → `docs/handbook/01-architecture.md` → `docs/handbook/02-conventions.md` → 任务卡引用的章节 → `docs/STATUS.md`。

## 1. 项目是什么

知周AI笔记 v3，一个本地优先的桌面笔记应用，是对旧版（`../kepler_web` + `../tailingai_desktop-test`）的完全重写。

- **存储**：笔记就是笔记库目录里的 Markdown 文件（与 Obsidian 兼容）；`.zznote/index.sqlite` 只是索引，可以随时删掉重建。
- **技术栈**：Electron（与 pasteguana 同一大版本，当前 44.x）+ Vue 3 + Pinia + Tiptap 3 + CodeMirror 6 + `node:sqlite`（FTS5）+ TypeScript strict + pnpm monorepo。
- **AI**：知识库问答用 **SAG2 免向量检索**（BM25 + 大模型判定 + 查询期多跳扩展，见 `docs/handbook/08-retrieval-sag2.md`）；通过 **MCP Server** 把笔记开放给外部 Agent。
- **商业化**：账号、遥测、Pro 授权、支付都接入 `../../runjam_web` 共享平台（产品 id `zznote`），客户端代码从 `../../pasteguana/lib` 移植。

需求以 `docs/handbook/` 为准。手册没写到的地方，按"最小、安全、可测试"的原则决定，并写 ADR（第 6 节）。

## 2. 当前状态

- 仓库状态：M0 地基四张卡 + M1 的 CORE-01（笔记库模型）、IDX-01（索引 worker 与 schema）、ED-01（编辑器核心与 Markdown 往返）、UI-01（应用外壳）、UI-02（文件树）、ED-02（源码模式与分栏）、RET-01（快速搜索）、ED-04（命令菜单与扩展）、ED-03（图片）、CORE-02（重命名引用更新）、PV-01（查看器框架）、PV-02（HTML 安全预览）、IMP-01（导入框架）、EXP-01（导出）、PV-03（PDF 与 Office 查看器）、IMP-02（各来源导入器）、IDX-02（文档正文进索引）、IMP-03（旧版 tnote 迁移）、ED-05（双链/标签/反链/属性）、ED-06（模板/每日笔记/快速记录/历史版本）、EXP-02（Word/批量导出）、MCP-01（只读 MCP Server）、RET-03（检索评测）、AI-01（AI 调用层）、AI-03（Prompt 注册表）、RET-02（SAG2 深度检索）已完成并合入 main、等待人工合并；按 `docs/handbook/12-roadmap.md` 的任务卡逐张开发。M0-04 的 ADR 0005（分词）、0008（FTS5）、0006（Markdown 保真）、0007（Tiptap 扩展）建议已分别由 IDX-01、ED-01 落地到手册 03/04/08，其余 ADR 的建议仍由对应功能卡落地；CORE-01 见 ADR 0011，IDX-01 见 ADR 0012，ED-01 见 ADR 0013，UI-01 见 ADR 0014，UI-02 见 ADR 0015，ED-02 见 ADR 0016，RET-01 见 ADR 0017，ED-04 见 ADR 0018，ED-03 见 ADR 0019，CORE-02 见 ADR 0020，PV-01 见 ADR 0021，PV-02 见 ADR 0022，IMP-01 见 ADR 0023，EXP-01 见 ADR 0024，PV-03 见 ADR 0025，IMP-02 见 ADR 0026，IDX-02 见 ADR 0027，IMP-03 见 ADR 0028，ED-05 见 ADR 0029，ED-06 见 ADR 0030，EXP-02 见 ADR 0031，MCP-01 见 ADR 0032，RET-03 见 ADR 0033，AI-01 见 ADR 0034，AI-03 见 ADR 0035，RET-02 见 ADR 0036，ED-07 见 ADR 0064，AI-14 见 ADR 0073，AI-15 见 ADR 0074，UI-08 见 ADR 0075。**M1「能记笔记」的全部卡片（CORE-01/02、IDX-01、RET-01、ED-01~06 全部 01/02/03/04/05/06）已完成**。设计 token 与组件规范见 `docs/DESIGN.md`。
- 谁在做什么、做到哪一步、分支合并顺序与遗留项，以 `docs/STATUS.md` 为准。

## 3. 常用命令

Node ≥ 22.22（推荐 24 LTS；chokidar 6 的 engines 要求，见 ADR 0011）；包管理器由根 `package.json` 的 `packageManager` 固定为 pnpm 12.18.0，corepack 会自动启用。

**当前可用**：

```bash
pnpm i                    # 安装依赖
pnpm dev                  # 构建并启动 Electron 应用
pnpm build                # 构建 desktop（主进程、preload、renderer）
pnpm dist:mac             # mac 安装包（无证书为 ad-hoc 测试包）；可追加 -- --arm64 / -- --x64
pnpm dist:win             # Windows nsis x64
pnpm check                # 六步：类型检查 → ESLint → Prettier → 依赖方向 → 文件行数 → 密钥扫描
pnpm test                 # Vitest 跑全仓单元测试，同时校验 core / index / editor 覆盖率四项 ≥ 80%
ZZNOTE_INDEX_PERF=1 pnpm test  # 额外跑 1 万篇笔记的建索引性能验收（默认只跑 200 篇冒烟）
pnpm test:e2e             # Electron 端到端：M0-02 安全基线 + CORE-01 笔记库 + IDX-01 索引 worker
pnpm --filter <包名> test  # 只测某个包，例如 pnpm --filter @zznote/core test
pnpm test:watch           # 监听模式
pnpm check:types          # 单独跑某一步：check:lint / check:format / check:deps / check:secrets
./scripts/release.sh --dry-run "预览发布"  # 发版预览（正式运行会升版本号、打 tag 并推送）
```

`pnpm check` 的类型检查分两个 project（纯 Node 包 / renderer）；密钥扫描在本机没有 gitleaks 二进制时用内置最小规则集兜底（有回归测试），CI 固定安装 gitleaks 8.30.1，检测到二进制时自动执行完整 `detect`。打包的 `beforePack`/`afterPack` 会扫描私钥与 `.env` 密钥值，详见手册 11 与 ADR 0004。`pnpm test` 通过 `@vitest/coverage-v8` 对 `packages/core/src`、`packages/index/src`、`packages/editor/src` 设 80% 阈值（手册 02）；`editor/src/extensions.ts` 只做扩展装配，由 ED-02/ED-04 在真实编辑器里验证，暂排除在覆盖率外。索引库的 1 万篇性能用例默认只跑 200 篇冒烟，避免拖慢 CI；需要全量数据时显式设 `ZZNOTE_INDEX_PERF=1`（ADR 0012）。

**由后续任务卡实现，当前还没有**：

| 命令 | 交付卡 |
|---|---|
| `pnpm eval:retrieval`（检索评测，需 judge 模型，不进 CI） | RET-03 |

## 4. 目录结构（详见 01-architecture.md）

```
apps/desktop/src/{main,preload,workers,mcp,renderer}
  main/vault-service.ts / vault-ipc.ts  多笔记库注册表持久化与 vault.* IPC 接线（CORE-01）
  main/index-service.ts                索引 worker 生命周期与 watchVault() 增量订阅（IDX-01）
  workers/index-{rpc,worker,client}.ts worker RPC 协议、worker 入口、主进程客户端（IDX-01）
packages/editor/src
  markdown.ts        remark 解析 + sourceRange 原文切片 + 保真序列化（ED-01）
  mapping*.ts        mdast ↔ Tiptap JSON 双向映射，按方向拆文件（ED-01）
  session.ts         LCS 块对齐 + 编辑会话，块身份追踪（ED-01）
  extensions.ts      Tiptap 3.34.0 扩展清单，全 MIT、不含 Pro（ED-01）
packages/{shared,core,index,retrieval,editor,preview,importers,exporters,ai,mcp,platform}
docs/handbook/    需求与设计（唯一需求来源）
docs/decisions/   ADR
docs/STATUS.md    任务看板
eval/             检索与 Markdown 往返评测
scripts/          check、package-security、before/after-pack、prepare-release、release-version、release.sh
.github/workflows/ CI（PR 检查 / tag 构建 macOS arm64/x64 与 Windows x64 / Release 草稿）
```

**依赖方向**：`shared ← core ← index ← retrieval ← mcp`；`importers` 依赖 `core`；`ai` 依赖 `shared`；`retrieval` 通过注入的 `JudgeFn` 使用 AI，**不能直接 import ai**。`core`、`index`、`retrieval`、`importers` **不能依赖 Electron**（MCP 进程和评测脚本要复用它们）。renderer 只能 import `shared`、`editor`、`preview`，以及 `window.zz`。

## 5. 硬性规则（违反任意一条，PR 不能合并）

### 安全

1. BrowserWindow 必须是 `contextIsolation:true`、`sandbox:true`、`nodeIntegration:false`、`webSecurity:true`。renderer 拿不到 Node、`ipcRenderer`、`shell`。
2. IPC 必须在 `packages/shared/src/ipc.ts` 里有 zod 契约；主进程处理器必须校验入参。
3. 所有文件路径必须经过 `core.resolveInVault()`（realpath 加前缀检查）。本地资源通过 `zznote-file://` 协议提供，不使用 `file://`。
4. 不加载任何第三方脚本或统计 SDK（遥测只在主进程走平台 SDK）。CSP 不能放宽到 `unsafe-eval`。
5. 禁止 `eval`、`new Function`；不可信内容（HTML 文件、导入内容、AI 输出）不能直接写进 `innerHTML` 或 `v-html`，必须先过 DOMPurify，或者用 ProseMirror Decoration、文本节点。
6. `shell.openExternal` 只允许 `http(s):`/`mailto:`；`shell.openPath` 只允许笔记库里的文件，可执行文件要先确认。
7. Key 和 token 只存在主进程，用 `safeStorage` 加密；不进 renderer，不进 MCP 进程，不写日志。
8. **仓库里不能出现任何密钥、token、私有源凭据**。`.npmrc` 不能带 `_authToken`。**禁止依赖需要私有源 token 的包**（包括 Tiptap Pro）。

### 用户数据

9. 笔记库里的文件属于用户。只写用户明确操作的文件和 `.zznote/`。写入必须原子化（写临时文件，fsync，再 rename）；如果文件被外部修改过，要提示冲突，**绝不静默覆盖**。
10. 不能自动给文件添加或改写 frontmatter；不认识的 frontmatter 字段原样保留。
11. Markdown 往返保真：对没有编辑过的块，"打开 → 保存"后必须逐字节不变（`eval/markdown-fixtures` 守护）。
12. 删除走系统回收站。批量修改（重命名更新引用、AI 整理、清理附件、MCP 写入）要先展示变更清单，由用户确认。

### 隐私

13. 日志、遥测、错误上报里禁止出现：笔记正文、标题、文件路径、搜索词、Prompt、AI 回答、Key、token、原始机器 ID。遥测事件只能用 `packages/platform/telemetry-events.ts` 白名单里的字段。
14. 调用 AI 时只发送用户选定的内容，或检索出的证据段落，不能整库上传。

### 工程

15. TypeScript strict，不用 `any`；单个文件不超过 400 行，单个 Vue 组件不超过 300 行；界面文字放进 i18n 文件。
16. 新增依赖：许可证必须允许商用（MIT/Apache/BSD/ISC/MPL），最近一年还在维护；在 PR 里写明理由。
17. 不能凭记忆断定某个库的 API、许可证、是否开源，要**安装后跑一下**再下结论。手册里标了"需验证"的地方，结论写进 ADR。

## 6. 工作流程

1. **认领**：在 `docs/STATUS.md` 里把任务卡状态改成 `进行中`，填上 Agent 名和分支名，这次修改单独提交。前置依赖没有完成的卡不能认领。
2. **分支**：`feat/<卡ID>-<简述>`，例如 `feat/ED-03-images`。一张卡对应一个分支、一个 PR。
3. **范围**：只改任务卡"范围"里列出的包。发现别处有问题，写进总结的"建议"部分，不要顺手修改。
4. **提交**：Conventional Commits，带卡号，例如 `feat(editor): 粘贴图片保存到附件目录 [ED-03]`。禁止写 "a"、"update" 这种提交信息。
5. **ADR**：做了取舍或验证结论，就写 `docs/decisions/NNNN-<标题>.md`（模板见 `docs/decisions/README.md`）。编号取当前最大编号加 1。
6. **完成**（DoD，见 02-conventions.md）：
   - 验收标准逐条满足；
   - `pnpm check && pnpm test` 通过；涉及界面的端到端测试也要通过；
   - 新增的 IPC、错误码、设置项、遥测事件都已登记；
   - 行为变了要改手册；
   - 不留没有卡号的 TODO。
7. **交接**：把 `docs/STATUS.md` 里的状态改成 `待审`，填上 PR 链接，写一行备注（遗留问题、后续卡）。合并由人来做。

## 7. 参考代码

| 来源 | 用途 | 规则 |
|---|---|---|
| `../kepler_web`、`../tailingai_desktop-test` | 旧版，参考交互和功能清单（见 13-legacy.md） | **只读，不能复制代码**（有安全问题和 bug） |
| `../../pasteguana` | 移植平台、AI 调用层、worker RPC、发布脚本、测试 harness | 可以移植。在文件头写 `// ported from pasteguana/<路径> @<commit>`，改掉产品名、地址和剪贴板相关逻辑 |
| `../../runjam_web` | 共享平台后端 | 要改动就在那个仓库**单独提 PR**，遵守它自己的 AGENTS.md 和 `docs/shared-platform-operations.md` |

## 8. 必须由人来做的事（Agent 只准备材料，不执行）

- 生产数据库迁移、Supabase Secrets、Waffo 商品和价格配置。
- 签名证书、公证账号、GitHub Secrets。
- 往 OSS 上传旧版升级通道的文件、发布正式版（CI 只建 Release 草稿）。
- 从旧后端导出激活码数据。
- 隐私政策、用户协议的文字内容。
- 吊销旧仓库里泄露的 Tiptap Pro token（见 13-legacy.md 的 S1）。

## 9. 总结报告格式（每张卡完成时输出）

```
卡号 / 分支 / PR
做了什么（要点）
验收标准逐条：✅/❌ + 证据（测试名、截图、数据）
pnpm check && pnpm test 输出摘要
新增的 ADR / 登记项
遗留问题与建议（带后续卡号）
```
