# 知周AI笔记 v3（zznote-app）

本地优先的 Markdown 笔记应用，自带 AI 知识库（SAG2 免向量检索）和 MCP Server。

- 需求与设计：[docs/handbook/README.md](docs/handbook/README.md)
- 开发规则（人和 Agent 都要遵守）：[AGENTS.md](AGENTS.md)
- 任务看板：[docs/STATUS.md](docs/STATUS.md)
- 架构决策：[docs/decisions/](docs/decisions/README.md)

## 本地启动

macOS 和 Windows 使用同一套开发命令。需要 Node.js 22.22 或更新版本（推荐 Node.js 24 LTS）和 pnpm 12.18.0。还没安装 pnpm 时，运行 `npm install --global pnpm@12.18.0`。

打开终端，在仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 会先构建并打开「知周AI笔记（开发版）」。应用打开后，选择一个文件夹作为笔记库。

如果知周已在运行，先退出再启动开发版。需要隔离偏好和笔记库列表时，可为开发版指定单独的数据目录。

**macOS**

```sh
ZZNOTE_USER_DATA=/tmp/zznote-dev pnpm dev
```

**Windows PowerShell**

```powershell
$env:ZZNOTE_USER_DATA = Join-Path $env:TEMP 'zznote-dev'
pnpm dev
```

### 默认快捷键

| 功能 | macOS | Windows |
| --- | --- | --- |
| 全局快速记录 | `⌘+Shift+Space` | `Ctrl+Shift+Space` |
| 全局独立 AI 助手 | `⌘+Shift+J` | `Ctrl+Shift+J` |
| 应用内 AI 侧栏 | `⌘+J` | `Ctrl+J` |

知周运行时，全局快捷键可从其他应用唤起小窗。「设置 → AI 服务」中的「AI 助手全局快捷键」可改键或关闭，问答栏顶部也能直接进入这项设置。快速记录的快捷键可在「设置 → 外观」中的「快速记录」调整。

### 构建安装包

macOS 运行 `pnpm dist:mac`。Windows 运行 `pnpm dist:win`，生成 x64 NSIS 安装包。产物位于 `apps/desktop/release/`。

> 状态：M0 地基四张卡 + M1 的 CORE-01（笔记库模型）、IDX-01（索引 worker 与 schema）、ED-01（编辑器核心与 Markdown 往返）均已交付、待人工按顺序合并；已能产出未签名的 macOS 安装包。CORE-01 提供多笔记库、路径守卫、原子写与冲突检测、frontmatter 原文保留、双链标签解析与文件监听；IDX-01 提供 SQLite/FTS5 索引、统一分词、Markdown 切块、增量索引与 worker RPC（1 万篇实测 9.9 秒建完）；ED-01 提供 remark 原文切片保真管线（60 个 fixture 逐字节不变）、mdast ↔ Tiptap 双向映射与 LCS 块身份追踪。取舍见 [ADR 0011](docs/decisions/0011-core-01-vault-model.md)、[ADR 0012](docs/decisions/0012-idx-01-index-worker.md) 与 [ADR 0013](docs/decisions/0013-ed-01-editor-core.md)。下一步候选是 RET-01 / UI-01，进度见 [docs/STATUS.md](docs/STATUS.md)。
