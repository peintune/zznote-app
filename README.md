<div align="center">
  <img src="apps/desktop/resources/icon.png" alt="知周 AI 笔记图标" width="124" height="124">
  <h1>知周 AI 笔记</h1>
  <p><strong>把资料留下来，也能沿着出处找回答案。</strong></p>
  <p>本地优先的 Markdown 工作台，内置 SAG2 免向量多跳检索和可追溯的 AI 问答。</p>
  <p>
    <a href="https://github.com/peintune/zznote-app/releases"><img src="https://img.shields.io/badge/GitHub-Releases-181717?style=for-the-badge&amp;logo=github" alt="GitHub Releases"></a>
    <a href="https://github.com/peintune/zznote-app/actions/workflows/build.yml"><img src="https://img.shields.io/github/actions/workflow/status/peintune/zznote-app/build.yml?branch=main&amp;style=for-the-badge&amp;label=Build&amp;logo=githubactions" alt="Build status"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-19796C?style=for-the-badge" alt="MIT License"></a>
    <a href="https://arxiv.org/abs/2610.22588"><img src="https://img.shields.io/badge/Retrieval-SAG2-B58945?style=for-the-badge&amp;logo=sqlite" alt="SAG2 retrieval"></a>
  </p>
  <p><a href="README.en.md">English</a> · <a href="#快速开始">快速开始</a> · <a href="#sag2-怎样找证据">SAG2</a> · <a href="#架构">架构</a> · <a href="#从源码开发">从源码开发</a></p>
</div>

![知周工作台，左侧是笔记库文件树，右侧是含表格和清单的 Markdown 笔记](docs/images/workspace.png)

## 能做什么

- **用自己的文件夹记笔记。** 打开一个本地文件夹作为笔记库，创建的笔记直接保存为 Markdown。支持可视化编辑、源码和分栏，支持双链、反链、标签、模板和历史版本。已有 Obsidian Markdown 库可以直接打开，第三方插件和专有语法的兼容性取决于具体用法。
- **跨笔记找答案。** 用关键词快速定位文件，或让 AI 助手跨多篇笔记收集证据。回答可以附上原文出处，点击引用回到笔记。问答范围可选整库、当前文件夹或当前笔记。
- **从桌面随时记录和提问。** 全局快捷键可唤起快速记录收集箱或独立的 AI 助手。它们也能从工作台右上角打开。
- **把笔记交给外部 Agent。** 本地 MCP 服务提供搜索、阅读、链接和扩展词等工具。默认只读，可以排除文件夹，或在单篇笔记的 frontmatter 中用 `mcp: false` 排除。详细配置见[外部 AI 手册](docs/handbook/09-mcp.md)。
- **把资料带进来，把成果带出去。** 支持常见来源导入、PDF 和 Office 文档预览，以及 Markdown、HTML、PDF 和 Word 导出。AI 助手还可以交付可保存的报告或演示文稿。

## 快速开始

1. 在 [GitHub Releases](https://github.com/peintune/zznote-app/releases) 查看可下载版本，按机器选择 macOS Apple Silicon、macOS Intel 或 Windows x64。也可以[从源码运行](#从源码开发)。
2. 打开知周，选择已有的 Markdown 文件夹，或用空文件夹创建新笔记库。编辑和关键词搜索可离线使用，无需账号。
3. 要体验 AI 问答，打开「设置 → AI 服务」，选择内置 AI 或配置自己的兼容模型。内置 AI 需登录，以服务端积分钱包计量。自配模型使用你配置的服务和凭据。

| 操作 | macOS | Windows |
| --- | --- | --- |
| 搜索笔记 | `⌘+P` | `Ctrl+P` |
| 打开应用内 AI 侧栏 | `⌘+J` | `Ctrl+J` |
| 全局打开或收起独立 AI 助手 | `⌘+Shift+J` | `Ctrl+Shift+J` |
| 全局快速记录 | `⌘+Shift+Space` | `Ctrl+Shift+Space` |

知周运行时可从其他应用使用全局快捷键，前提是组合键未被占用。助手快捷键可在「设置 → AI 服务」修改，快速记录可在「设置 → 外观」修改。

## SAG2 怎样找证据

知周的深度检索参考 [SAG2 论文](https://arxiv.org/abs/2610.22588)。建索引时把笔记拆成带有标题层级和出处的段落，用 SQLite FTS5 建立全文索引，不产生向量，也不调用模型。模型参与的是**查询时的证据判定**。

```mermaid
flowchart LR
    Files[本地 Markdown 与支持的文档] --> Chunks[切块与分词]
    Chunks --> FTS[(本地 SQLite FTS5)]
    Q[问题与笔记范围] --> BM25[BM25 首轮检索]
    FTS --> BM25
    BM25 --> Judge[批量证据判定]
    Judge -->|需要更多证据| Hop[从高分段落抽词<br/>沿双链、反链或同标签扩展]
    Hop -->|检索未见段落| FTS
    Judge -->|证据充分或达到预算| Rank[证据排序与出处编号]
    Rank --> Answer[生成带引用的回答]
```

1. **先找候选。** 关键词经与建库一致的分词器处理，由 BM25 召回首批段落。快速搜索可以直接返回这一步的本地结果。
2. **判定哪些段落有用。** 深度检索把问题、已选证据和一组候选交给判定模型。可以用配置的 JEV 判定服务，或用聊天模型执行结构化判定。判定区分直接证据、能连接下一篇笔记的桥接材料和无关段落。
3. **顺着线索再搜。** 从高分段落提取扩展词，结合笔记本身的双链、反链和标签寻找新候选。满足停止条件后排序并保留出处。判定不可用时，可以回退到词法结果。

知周的检索实现增加了笔记链接扩展和批量判定等应用层取舍。实现、参数和评测入口见[检索手册](docs/handbook/08-retrieval-sag2.md)和[检索评测](eval/retrieval/README.md)。

![AI 助手对演示笔记库给出摘要，显示引用和检索过程入口](docs/images/assistant.png)

上图使用演示笔记库和模拟模型拍摄，展示带引用的问答界面。

## 架构

```mermaid
flowchart LR
    UI[Vue 3 工作台<br/>Tiptap 与 CodeMirror] <-->|校验后的 IPC| Main[Electron 主进程<br/>文件操作、AI、设置]
    Main <-->|读写原文| Vault[(本地 Markdown 笔记库)]
    Main <-->|构建与查询| Index[索引 Worker]
    Index <-->|增量索引| Vault
    Index -->|更新索引| FTS[(SQLite FTS5)]
    Main -->|问题与相关资料| Model[内置 AI 或自配模型]
    Agent[外部 Agent] <-->|本机 stdio| MCP[MCP 服务]
    MCP -->|限定范围读取| Vault
    MCP -->|搜索| FTS
```

| 层 | 实现 |
| --- | --- |
| 桌面与编辑器 | Electron、Vue 3、TypeScript、Pinia、Tiptap 3、CodeMirror 6 |
| 文件模型 | Markdown 是原始数据。索引放在笔记库的 `.zznote/` 中，可从文件重建 |
| 检索与 AI | SQLite FTS5、BM25、SAG2 式多跳检索。助手支持工具调用、引用和本地任务恢复 |
| 外部集成 | 本地 stdio MCP。典型使用方式是让 Agent 先搜索，再按需读取笔记 |

编辑和建索引在本机进行。发起 AI 请求时，问题、相关证据或你交给助手的资料会发送给所选模型服务。使用统计由用户选择，亦可在设置中修改。详细的数据流见[架构手册](docs/handbook/01-architecture.md)。

## 从源码开发

需要 Node.js **22.22 或更新版本**（推荐 Node.js 24 LTS）和 **pnpm 12.18.0**。没有 pnpm 时，可运行 `npm install -g pnpm@12.18.0`。

```sh
git clone https://github.com/peintune/zznote-app.git
cd zznote-app
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 会构建并启动 Electron。若需要与已安装版本隔离，先退出正在运行的知周，再从所选终端设置开发数据目录。

```sh
# macOS
ZZNOTE_USER_DATA=/tmp/zznote-dev pnpm dev
```

```powershell
# Windows PowerShell
$env:ZZNOTE_USER_DATA = Join-Path $env:TEMP 'zznote-dev'
pnpm dev
```

| 命令 | 用途 |
| --- | --- |
| `pnpm check` | 类型、lint、格式、依赖方向、文件大小与密钥扫描 |
| `pnpm test` / `pnpm test:e2e` | 单元测试与 Electron 端到端测试 |
| `pnpm build` | 构建主进程、preload、worker 和界面 |
| `pnpm dist:mac` / `pnpm dist:win` | 构建当前平台的安装包。产物在 `apps/desktop/release/` |

应用在 [`apps/desktop`](apps/desktop)，Markdown、索引、检索、AI 和 MCP 实现在 [`packages`](packages)。参与开发前请阅读[开发规范](AGENTS.md)和[项目手册](docs/handbook/README.md)。

## 许可证与安全报告

客户端代码采用 [MIT 许可证](LICENSE)。第三方代码和依赖保留各自的许可条件，见[第三方声明](THIRD_PARTY_NOTICES.md)。官方托管服务的账号、额度和服务条款单独适用。

安全问题请走[私下报告渠道](SECURITY.md)。一般功能建议和使用反馈可以提交 [GitHub Issue](https://github.com/peintune/zznote-app/issues)。
