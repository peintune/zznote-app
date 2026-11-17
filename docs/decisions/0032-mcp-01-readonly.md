# 0032 MCP-01 只读 MCP Server

- 日期：2026-11-15
- 状态：已接受
- 相关：MCP-01、手册 09「MCP Server」、ADR 0010（SPK-6 启动方式）、ADR 0017（RET-01）、ADR 0029（ED-05 反链）

## 背景

手册 09 要把笔记库开放给外部 Agent（Claude Desktop / Claude Code / Cursor / Cherry Studio）。ADR 0010（SPK-6）已经把启动方式钉死：`ELECTRON_RUN_AS_NODE=1 <二进制> zznote-mcp.js --vault <路径>`，并实测了「app 模式 `--mcp` 会被单实例锁杀掉」。本卡实现只读的那一半工具。

## 决策

### 1. 引入 `@modelcontextprotocol/sdk@1.32.2`（MIT）

硬性规则 17 要求「不能凭记忆断定某个库的 API、许可证，要装上去跑一下」。实测结论：

- 许可证 MIT，`npm view` 确认，非私有源；
- 1.32.2 是唯一 `latest`，不是预发布；
- 导出路径确认可用：`@modelcontextprotocol/sdk/server/mcp.js`（`McpServer`）、`/server/stdio.js`（`StdioServerTransport`）、`/client/index.js` 与 `/inMemory.js`（测试用）；
- `McpServer.registerTool` 收 `{ title, description, inputSchema, annotations }`，`inputSchema` 是 zod raw shape（不是 `z.object(...)` 整体）。

**这个依赖是必须的**：MCP 是 JSON-RPC 上的协议，自己实现要写 initialize 协商、能力声明、tools/list、tools/call、resources、错误码——那是几百行协议代码，而且客户端兼容性风险高（各家实现的细节差异）。SDK 是官方维护的参考实现，引它是唯一合理选择。

### 2. 三层拆分：tools（纯业务）/ server（协议）/ main（传输）

| 层 | 文件 | 依赖 SDK | 为什么 |
|---|---|---|---|
| 业务 | `packages/mcp/src/tools.ts` + `tools-read.ts` | 否 | 范围白名单、路径守卫、检索、读取——这些能用普通单测覆盖，不必起 transport |
| 协议 | `packages/mcp/src/server.ts` | 是 | 只做「注册工具 + 序列化结果 + 包装错误」，没有业务判断 |
| 传输 | `apps/desktop/src/mcp/main.ts` | 是 | stdio 入口，解析 argv/env，开索引 |

这样「越权检查」只有一处（`tools.ts` 的 `inScope` / `safeResolve`），不会因为漏写某个工具而漏检。`server.ts` 里没有任何 `if (path.startsWith(...))` 这类判断。

### 3. 范围白名单：三条规则，环境变量配置

```ts
inScope(relPath, scope):
  1. 任一段以 `.` 开头或等于 node_modules → 拒绝（`.zznote` 永远不暴露）
  2. exclude 前缀命中 → 拒绝
  3. include 非空且未命中 → 拒绝
```

**用环境变量而不是读 `.zznote/config.json`**：MCP 进程读配置文件也能做到，但那等于「外部 Agent 通过改配置给自己扩权」。环境变量由用户在客户端配置里写（`ZZNOTE_MCP_INCLUDE` / `ZZNOTE_MCP_EXCLUDE`），权限边界在用户手里。

**路径守卫不放松**：`safeResolve` 里调 `resolveInVault`（realpath + 前缀检查），`../`、绝对路径、符号链接逃逸都拒。E2E 与集成测试各验了一遍。

### 4. 七个只读工具，两个刻意不做的事

| 工具 | 做什么 |
|---|---|
| `search_notes` | 文件级检索（走 RET-01 的 `searchFiles`），带 folder / tags 过滤 |
| `read_note` | 读原文 + frontmatter，支持按标题或行范围截取 |
| `list_notes` | 列文件，可递归，cursor 分页 |
| `get_links` | 出链 + 反链 + 「提到了但没链接」（复用 ED-05） |
| `list_tags` | 标签与计数 |
| `get_recent` | 最近修改 |
| `expand_terms` | 扩展词 + 同标签邻居，供调用方自己做多跳 |

**不做 `deep_search`**：手册 09 那条要求「调 App 的 AI 判定」，而 MCP 进程不能访问 AI Key（安全要求）。手册自己给了更好的替代：「提供 `search_notes` + `expand_terms` + `read_note` 这些原子工具，让 Claude 这类强模型自己担任 JEV 判定者」。这正是 `expand_terms` 存在的原因，工具 description 里也写明了这个用法。

**不做 resources 与 prompts（本期）**：手册要求两者都有，但本卡优先把工具做扎实——工具是 Agent 真正会调的东西，resources 依赖客户端是否支持附加资源（Claude Desktop 支持、其他客户端参差）。已在遗留里记明。

### 5. 结果一律 JSON 文本 + 20k 截断

所有工具返回 `JSON.stringify(value, null, 2)`，单次上限 20k 字符（手册 09）。截断时**不静默**：返回里带 `truncated: true`，让 Agent 知道「还有更多，用分页或缩窄条件」。

`read_note` 的 `truncated` 在顶层；`search_notes` 也在顶层——这两个是最容易超限的工具。

### 6. 错误转工具结果，不让连接断

```ts
catch (error) → { content: [{ type: 'text', text: `错误：${message}` }], isError: true }
```

只给 `message`，**不给堆栈**：堆栈里有本地绝对路径（隐私规则 13）。客户端看到 `isError: true` 能自己决定换参数重试；如果抛出到 JSON-RPC 层，连接就断了，用户只能重启客户端。

### 7. 打包：`extraResources`，不是 asar

MCP 产物必须放在 asar **外部**：`ELECTRON_RUN_AS_NODE=1 <二进制> <脚本路径>` 里那个脚本路径要是真实文件，asar 内的 `.cjs` 无法被当作入口执行。所以 `electron-builder.json` 加了 `extraResources: dist/mcp/zznote-mcp.cjs → mcp/zznote-mcp.cjs`。

**产物必须是 `.cjs` 而不是 `.js`**：根 `package.json` 有 `"type": "module"`，用 `.js` 会被 Node 当成 ESM 跑，报 `module is not defined in ES module scope`（实测踩到）。同时入口的自动启动判定也要认 `.cjs`——第一版写的是 `endsWith('zznote-mcp.js')`，改名后**整个 main() 从未被调用**，进程静默退出，冒烟脚本报 `Connection closed`。

### 8. stdout 是协议通道

任何 `console.log` 都会污染 JSON-RPC 帧。所以 `main.ts` 里所有输出都走 `console.error`，代码注释也写明了这一条。`experimentalWarning: SQLite ...` 那类是 Node 打到 stderr 的，无影响。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 自己实现 MCP 协议 | 几百行协议代码 + 客户端兼容性风险；官方 SDK 是参考实现 |
| app 模式 `--mcp`（手册方案 a） | ADR 0010 已实测：被单实例锁 `app.quit()`，stdio 立刻断 |
| 读 `.zznote/config.json` 取范围 | 外部 Agent 能改配置给自己扩权；环境变量的边界更清楚 |
| 实现 `deep_search` | MCP 进程拿不到 AI Key；手册自己给了「让调用方模型当判定者」的更好方案 |
| 把 MCP 产物打进 asar | `ELECTRON_RUN_AS_NODE` 执行不了 asar 内的脚本 |
| 用 `.js` 后缀 | `type: module` 会把它当 ESM，报 `module is not defined` |

## 证据

- 集成测试 `packages/mcp/tests/server.test.ts`（18 条）+ `tools-read.test.ts`（4 条）+ `smoke.test.ts`（1 条），共 23 条，用 SDK 的 `InMemoryTransport` 走**真实 JSON-RPC**：
  - 七个工具全部注册、都有 description 与 inputSchema、都标 `readOnlyHint: true`；
  - `search_notes` 命中正文、folder 收窄、空 query 被 schema 拒；
  - `read_note` 返回 frontmatter、`heading` 只返回该节、找不到标题报错、行范围截取；
  - **越权四连**：exclude 目录读不到、include 之外读不到、`../` 被守卫拒、`.zznote` 永远拒；
  - `list_notes` 默认不递归 / recursive 递归、limit+cursor 分页；
  - `get_links` 同时给已链接与提而未链、`list_tags` 聚合、`get_recent` 倒序、`expand_terms` 同标签邻居 + 出链目标 + exclude 生效；
  - **只读模式**：调用 `create_note` 报错、工具列表里没有任何写工具。
- **真实 stdio 冒烟** `packages/mcp/smoke.mjs`：起打包产物 `dist/mcp/zznote-mcp.cjs`，用真 `StdioClientTransport` 走完整握手 → 列出 7 个工具、搜索命中、读取正常、`../outside.md` 返回 `isError: true`。
- 全仓：`vitest run` 68 文件 924 测试（919 通过；`tests/package-security.test.mjs` 5 条因当前沙箱不能写 asar 而失败，改动前同样失败）；`node scripts/check.mjs` 六步全过。

**实测抓到的两个 bug**：
1. 产物用 `.js` 后缀 → `module is not defined in ES module scope`（根 package.json 是 `type: module`）。改 `.cjs`。
2. 改后缀后，入口自动启动判定还是 `endsWith('zznote-mcp.js')` → `main()` **从未执行**、进程静默 exit 0，客户端只看到 `Connection closed`。这是「改了名字忘改判断」的典型，且**单测完全覆盖不到**（单测 import 的是模块函数，不经过入口判断）——只有跑真实打包产物的冒烟能发现。

## 影响

- 手册 09 需要补：只读工具清单（七个）、`deep_search` 为何不做的理由、范围白名单用环境变量、20k 截断约定、`extraResources` 与 `.cjs` 后缀这两个打包约束。
- 新增依赖 `@modelcontextprotocol/sdk@1.32.2`（MIT，仅 `packages/mcp` 与 `apps/desktop` 使用）。
- `packages/mcp` 从骨架变为真实实现：`tools.ts`（主链路）、`tools-read.ts`（读取补充）、`server.ts`（协议）。
- `apps/desktop/src/mcp/main.ts` 为 stdio 入口，构建到 `dist/mcp/zznote-mcp.cjs`，并进入 `extraResources`。
- 遗留：**resources（`zznote://note/...`）与 prompts 未做**；设置页的「一键复制配置」与「调用日志」未做（属 UI 侧，需要 PLT-03 的设置页框架）；写工具（MCP-02，Pro）；Streamable HTTP 传输（v3.1）；调用日志与遥测埋点（PLT-05）。
