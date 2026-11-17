# 0034 AI-01 AI 调用层：从 pasteguana 移植并补齐工具调用与多 provider

- 状态：已接受
- 日期：2026-11-15
- 任务卡：AI-01（依赖 M0-01）

## 背景

手册 07 给了完整的移植清单（`pasteguana/lib/ai-*.js` → `packages/ai/src/*.ts`）。旧实现的质量出乎意料地好：三层超时、wire 上限、错误脱敏、流式解析该有的都有，且每一条都有明确动机。所以这次**以移植为主、重写为辅**——不是「旧代码不好」，而是旧代码的耦合结构（与 history/repository/clipboard 绑在一起）搬不过来。

## 决定

### 1. 保留旧实现的五条硬约束（逐条都有原因）

| 约束 | 为什么 |
|---|---|
| 三层超时（总 / 首字节 120s / 停顿 60s） | 只设总超时的话，服务端不断开也不发内容时用户要干等 300 秒 |
| `MAX_OUTPUT` 64k 字符 + `MAX_WIRE` 2MB | 前者防话痨，后者防对端返回超大响应打爆内存 |
| `finish_reason !== 'stop'` 一律不完整 | 静默接受会让用户以为拿到了完整答案 |
| 错误体只读前 16KB + 白名单 code/param | 错误体可能回显 Key 或原文 |
| `redirect: 'error'` | 跟随重定向会把 `Authorization` 带去别的主机 |

### 2. 新增：工具调用（`tools` / `tool_calls`）

旧实现没有，但问答（要读笔记）与整理（要写标签）都需要。协议形状按 OpenAI function calling，两个实现要点：

- **流式时 `arguments` 是分段的**，必须按 `index` 归位并拼接。半截 JSON 解析失败时用户看到的是「模型返回了非法参数」，很难排查。
- **工具调用的正常结束是 `finish_reason: 'tool_calls'` 而不是 `'stop'`**。按「不等于 stop 就算截断」的规则会把它误判成失败——这是移植时最容易漏的一处，`provider.test.ts` 里单独钉了一条。

### 3. 新增：多 provider + 按用途分档（手册 07）

旧版只有一个 `default` 服务。新版支持多个 provider，且 `chat` / `judge` / `complete` / `organize` 四档可以各指一个。

省钱的关键就在这里：「判定用便宜模型、对话用强模型」。如果只能配一个服务，用户要么全程烧强模型，要么全程用弱模型。

配套的两条行为：

- 第一个 provider 自动成为所有用途的默认（只配一个服务是最常见用法）。
- 用途没配时退回第一个 provider，**不报错**。

### 4. `safeStorage` 改为依赖注入

旧版直接 `require('electron').safeStorage`，导致这份含密钥的逻辑完全无法单测。现在只要求传入 `SafeStorageLike`（4 个方法），测试传内存实现——`settings.test.ts` 里 24 条用例全靠这个才跑得起来。

同时保留旧版最重要的一条：**`basic_text` 后端必须当作不可用**。那是 Linux 上的明文兜底，用它「加密」等于把 Key 以 base64 存盘。不可用时要拒绝保存并提示用户勾「仅本次运行」。

### 5. 队列重写（不复用 `ai-tasks.js`）

旧的 `AITasks` 与 `history` / `repository` / `settings` 强耦合，还带计费快照。按手册 07 只保留语义：并发 2、排队 8、优先级、可取消、关闭时拒收。

**修掉旧实现的一个真实缺陷**：`cancel(id)` 只从队列里删，对**正在跑**的任务返回 false 而不 abort。结果是界面上「取消」按钮对进行中的请求无效，用户只能等它跑完。单测抓到后改成维护 `inflight` map，取消时真的中断请求。

### 6. 超时与错误的两处细节修正

- **成功路径上不再无条件 `controller.abort()`**：旧实现无条件 abort，请求已结束时会把 `signal.reason` 塞给一个没人等的 promise，产生 unhandled rejection（单测实测到）。
- **`TypeError` 转「无法连接」时带 `cause`**：不带的话排查「是 DNS 还是 TLS 还是代理」只能靠猜。

### 7. 不移植 `ai-conversation.js` / `ai-repository.js`

对话记录要存 `userData/ai-conversations.sqlite`，那属于 AI-05（问笔记面板）的交付范围。本卡只提供「发一次调用」的能力。

## 验证

- `pnpm check` 六步全过
- `pnpm test`：`packages/ai` 74 条（endpoint 16 / provider 20 / settings 24 / queue 13 + smoke 1）
- `pnpm smoke:ai`：**真实 HTTP** 起本地 SSE 服务，验证
  - 一片 JSON 被两次 `write` 拆开时能正确拼回（真网络就是这么切的）
  - 401 错误归一成「AI 服务拒绝访问…」且**密钥不出现在错误信息里**

单测用假 fetch 覆盖协议细节（`finish_reason` 四态、工具调用增量拼接、超时、取消），冒烟覆盖真实网络栈（分片位置、reader 背压）。两者互补：假 fetch 无法复现「连接断了但没收到 DONE」，真实网络无法稳定复现各种 `finish_reason`。

## 后果

- AI-03（Prompt 注册表）可以直接基于 `generate()` 与 `AiQueue` 实现。
- AI-02（托管路由）需要在 `AiService` 上再加一个「来源」维度（BYOK vs 托管），目前 `credentials()` 只处理 BYOK。
- RET-02（deep 检索）的 `judge` 用途可以直接用 `credentials('judge')` 拿到便宜模型。

## 遗留

- **`AiService` 没有「来源」字段**：BYOK 与托管走的都是 `Authorization: Bearer`，但托管的 URL 与会话 token 语义不同。留给 AI-02，现在硬塞进去只会猜错形状。
- **重试策略没做**：429 / 5xx 目前直接失败。手册 07 没说要不要自动重试，且「自动重试」对计费有影响（可能重复扣费），留给 AI-02 与计费一起设计。
- **没有 streaming 的 usage 累计**：只有服务端在最后一片给 `usage` 时才能拿到；部分厂商流式不给 usage，那 `avgInputTokens` 这类指标就是空的。
- **不支持 anthropic 原生协议**：只做 OpenAI 兼容端点（手册 07 也只要求这个）。
- **`settings` 的并发写用内存链串行**：多窗口（将来多实例）下仍可能互相覆盖，需要文件锁；当前单窗口无问题。
