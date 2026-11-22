# 09 MCP Server

## 目标

让外部 Agent（Claude Desktop、Claude Code、Cursor、Codex、Cherry Studio 等支持 MCP 的客户端）能**搜索、阅读、写入**知周笔记库，把笔记库变成用户在所有 AI 工具中共用的"个人上下文"。

## 运行方式

- 入口：`apps/desktop/src/mcp/main.ts`，打包到 `resources/mcp/zznote-mcp.cjs`（**必须是 `.cjs`**：根 `package.json` 是 `type: module`，用 `.js` 会被当 ESM 跑而报 `module is not defined`；也**必须在 asar 外**，`electron-builder.json` 的 `extraResources` 配了这一步）。
- 实现分层（ADR 0032）：`packages/mcp/src/tools.ts` + `tools-read.ts`（纯业务，不依赖 SDK，可普通单测）/ `server.ts`（协议注册）/ `apps/desktop/src/mcp/main.ts`（stdio 入口，解析 argv 与环境变量）。
- 启动方式（stdio 传输）：用 Electron 自带的 Node 运行，这样用户不用另外装 Node。

  ```json
  {
    "mcpServers": {
      "zznote": {
        "command": "/Applications/知周AI笔记.app/Contents/MacOS/知周AI笔记",
        "args": ["--mcp", "--vault", "/Users/me/我的笔记库"],
        "env": { "ELECTRON_RUN_AS_NODE": "1" }
      }
    }
  }
  ```

  主进程入口检测到 `--mcp` 参数时，不创建任何窗口，直接运行 MCP Server（或者 `ELECTRON_RUN_AS_NODE=1` 直接执行 mcp 脚本，二选一，写 ADR）。**需验证**：macOS 签名和公证之后，这种调用方式能否正常工作，Windows 路径中有中文时是否有问题。
- 可选（v3.1）：Streamable HTTP 传输，只监听 `127.0.0.1` 的随机端口，用 Bearer token 鉴权（token 在设置页面生成）。
- 数据访问：直接读写笔记库（复用 `packages/core`、`index`、`retrieval`），见 01 的进程模型。

## 设置页面（"MCP / 外部 AI"）

- 总开关，默认关闭。
- 权限：**只读**（默认）/ 读写。读写模式需要 Pro（00）。
- 范围：选择暴露哪些笔记库和文件夹（白名单）；排除的文件夹（默认排除 `.zznote`，还可以手动加 `私密/` 之类）；frontmatter 里写了 `mcp: false` 的笔记永远不暴露。
  - **`mcp: false` 已实现**（MCP-03，ADR 0095）：值为 `false`、`no`、`off`、`0` 都算（不区分大小写，带引号也算），`true`、没写、拼错都照常暴露。判定每次读磁盘上的文件头，不依赖索引（索引可能落后于刚做的修改）。被隐藏的笔记搜不到、列不出、不出现在反链、提及、标签计数和同标签邻居里；读取和修改时的报错与「文件不存在」逐字相同，Agent 无法靠措辞探测。唯一例外是 `create_note`，它必须拒绝覆盖，只会说「文件已存在」。
  - 设置页和文件夹右键里的开关**尚未做**，目前需要用户自己在 frontmatter 里写。
- 一键复制配置：针对 Claude Desktop、Claude Code（直接给出 `claude mcp add ...` 命令）、Cursor、通用 JSON 分别生成。可选"自动写入 Claude Desktop 配置文件"，写之前先备份原文件。
  - **设置页已实现**（MCP-05，ADR 0098）：设置 →「外部 AI」。四个客户端标签生成配置并一键复制（Claude Code 是一条 `claude mcp add` 命令，其余是 `mcpServers` JSON）；读写开关（默认关）；不对外开放的文件夹。「自动写入 Claude Desktop 配置文件」**未做**，目前只复制。
  - **权限通过环境变量传给 MCP 进程**：`ZZNOTE_MCP_MODE=readwrite` 才开写工具，没写或写错一律只读；`ZZNOTE_MCP_PRO=1/0` 是生成配置时 App 判定的授权快照；`ZZNOTE_MCP_EXCLUDE`、`ZZNOTE_MCP_INCLUDE` 是逗号分隔的目录。设置存在 `userData/mcp-settings.json`，不放进笔记库。
  - **限制**：配置是生成时的快照。授权失效或改了设置后，需要重新复制并替换客户端里的配置才会生效，已复制出去的旧配置仍写着读写。
  - 范围比较按规范形（不区分大小写、Unicode 归一化、抹平 `./` 与重复斜杠）并解开符号链接，换写法或经链接都绕不过 `exclude`。
- 调用日志：最近 200 次工具调用（时间、客户端、工具名、参数摘要、结果大小），存在本机，可以清空。
- 写操作默认要确认：MCP 写入时，如果 App 正在运行，就弹系统通知并在 App 内确认；App 没运行时，按设置选择"拒绝"或"允许"，默认拒绝。**需验证** MCP 的 elicitation 能力能否替代这个机制；能用时优先用。

## 工具（Tools）

所有工具都检查范围白名单和笔记级隐私开关（`mcp: false`）。返回内容都有大小上限（单次默认 20k 字符，带分页 cursor）。

**MCP-01 已实现七个只读工具**（见 ADR 0032）：`search_notes`、`read_note`、`list_notes`、`get_links`、`list_tags`、`get_recent`、`expand_terms`。全部标 `readOnlyHint: true`，工具列表里**没有任何写工具**。

**`deep_search` 刻意不做**：它要求调 App 的 AI 判定，而 MCP 进程拿不到 AI Key（安全要求）。手册本段末尾给的方案更好——提供原子工具让调用方的强模型自己当判定者，`expand_terms` 就是为此存在。

| 工具 | 权限 | 参数 | 返回 |
|---|---|---|---|
| `search_notes` | 读 | `query`, `folder?`, `tags?`, `limit=10` | 命中列表：路径、标题、片段、分数、修改时间（quick 模式，不调用 LLM） |
| `deep_search` | 读 | `query`, `folder?`, `max_hops=2` | 证据段落加检索过程。**判定模型的来源**：如果 App 里配置了 AI，就用 App 的配置（计入额度）；否则返回"候选加扩展词"，让调用方的 LLM 自己做下一跳（见下） |
| `expand_terms` | 读 | `chunk_ids[]`, `exclude_terms?` | SAG2 扩展词加图谱邻居，供外部 Agent 自己做多跳检索 |
| `read_note` | 读 | `path`, `heading?`, `start_line?`, `end_line?` | Markdown 原文（可以只读某个标题下的内容）、frontmatter |
| `list_notes` | 读 | `folder?`, `recursive?`, `sort?`, `cursor?` | 文件列表 |
| `get_links` | 读 | `path` | 出链、反链、提到但没链接的地方 |
| `list_tags` | 读 | — | 标签和数量（只统计范围内、非私密的笔记） |
| `get_recent` | 读 | `days=7` | 最近修改的笔记 |
| `create_note` | 写 | `path`, `content`, `frontmatter?` | 新路径。已存在就报错，不会覆盖 |
| `append_to_note` | 写 | `path`, `content`, `heading?` | 追加到末尾，或追加到某个标题下 |
| `update_note` | 写 | `path`, `old_text`, `new_text` | **只允许精确片段替换**（old_text 必须唯一匹配），不提供整篇覆盖。写之前自动存历史版本 |
| `add_to_inbox` | 写 | `content`, `source?` | 追加到今天的收集箱 |

**外部 Agent 自己做多跳检索**：提供 `search_notes` 加 `expand_terms` 加 `read_note` 这些原子工具，让 Claude 这类强模型自己担任 JEV 判定者，自行决定下一跳。这样不消耗用户的 AI 额度，效果通常也更好。工具的 description 要写清楚这种用法。

## 资源（Resources）和提示词（Prompts）

- Resources：`zznote://note/<相对路径>`，客户端可以把笔记作为上下文附加到对话里；`resources/list` 支持分页。
- Prompts：`summarize_note`、`weekly_review`、`find_related`。

## 安全

- 路径参数一律经过 `resolveInVault`，并检查范围白名单。
- 写入的内容不执行、不渲染，只按纯文本写进文件。写入的新文件后缀固定为 `.md`。
- 写操作有频率限制（默认每分钟 30 次），每次都记日志。
- MCP 进程**不能访问**账号 token 和 AI Key 的明文。需要调用 AI 时，经本机 IPC 请 App 代为调用；App 没运行时，deep_search 退化为原子工具模式。

## 测试

- 用 `@modelcontextprotocol/sdk` 的 client 写集成测试：每个工具的正常路径、越权访问（超出范围、路径穿越）、只读模式下调用写工具被拒绝、分页。
- **已落地**：`packages/mcp/tests/`（用 `InMemoryTransport` 走真实 JSON-RPC）+ `packages/mcp/smoke.mjs`（起 `pnpm build` 的产物走真实 stdio，手动跑）。
- **打包产物启动由 `tests/mcp-bundle.test.mjs` 在 `pnpm test` 里自动守着**（MCP-04，ADR 0096）：用与 `build.mjs` 相同的参数构建真实入口，起子进程握手并调一次工具。只测源码的单测看不到 esbuild 打成单个 CJS 之后的行为，MCP-02 因此悄悄引入过一次「产物启动即崩」。
- **MCP 包里不要用动态 `import()`**：esbuild 打 CJS 时，被动态引入的模块会连同依赖子树（含 zod）被包成懒初始化，而 MCP SDK 在模块顶层就调用 zod，产物会启动即崩。
- 用 MCP Inspector 与 Claude Desktop / Claude Code 手工验收，截图放进 PR（**待人工完成**）。

## 遥测

只记录：工具名、成功与否、耗时、客户端名称（从 MCP initialize 的 clientInfo 获取）。**不记录参数和返回内容。**
