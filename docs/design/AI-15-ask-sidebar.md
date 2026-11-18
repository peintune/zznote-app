# AI-15 问答右侧栏、会话历史与多轮追问：设计方案

- 状态：已实现，待审（实现决策与验证见 ADR 0074；下文保留开发前的现状和原始方案）
- 基于分支：`feat/AI-14-judge-provider`（AI-14 尚未合入 main。AI-15 要用到它的判定服务类型，合入前请基于该分支开发，合入后再 rebase）
- 开发规则：`AGENTS.md`；开工前把 `docs/STATUS.md` 里这张卡改成「进行中」并单独提交（本卡还没有登记，需要新增一行）
- 下一个 ADR 编号：0074（0073 是 AI-14）

## 1. 目标与来源

用户试用后的三条诉求：

1. 问答放在**右侧栏**，不是居中的弹窗。
2. 能**看历史会话**、**新建会话**、在同一会话里**连续追问**。
3. 回答**流式输出**（现有能力，要在新界面里保持）。

已经确定的产品决定（用户已选）：

- 居中弹窗**整个替换**成右侧栏，不保留两套界面。
- 问答栏**独立**于现有右侧面板（相关、大纲、反链、标签、属性），两者可以并排显示。

## 2. 现状（已逐项核对过代码）

| 项 | 现状 | 位置 |
|---|---|---|
| 问答界面 | 居中模态弹窗，一问一答，点引用会关掉弹窗 | `renderer/components/AskPanel.vue`（`openSource` 里 `emit('close')`，约第 131 行） |
| 流式输出 | **已有**：主进程推累计全文，按 `requestId` 过滤，可取消 | `ask-session.ts`、`composables/useAsk.ts`、`lib/ask-progress.ts` |
| 多轮 | **没有**：`askNotes` 只收一个问题 | `packages/ai/src/ask/ask.ts:83`（注释写明不做多轮；`askNotes` 在第 87 行） |
| 会话存储 | **没有**。手册 07 预留了 `userData/ai-conversations.sqlite`，没实现 | `docs/handbook/07-ai.md` |
| 范围选择 | 已有（整库、当前文件夹、当前这篇、是否含代码） | `lib/ask-scope.ts`、`AskScopeBar.vue` |
| 入口 | `Cmd+J`（空白打开）与侧栏顶部输入框（带问题打开并自动提交） | `AppShell.vue`、`SidebarAsk.vue`、`composables/useShortcuts.ts` |
| 布局 | `.body` 里是 侧栏 + `.main`；`.main` 里 `.content` 是 编辑器 + `AppPanel` | `components/AppShell.vue`、`styles/shell.css` |

## 3. 范围

**包含**：右侧栏界面、会话的增删改查与持久化、多轮追问（含追问的检索处理）、流式输出沿用、居中弹窗移除、相关 E2E 迁移。

**不包含**（各自另开卡，不要顺手做）：

- **Agent / 工具调用**（建议 AI-16）。前置是先验证用户的 `deepseek-v4.1-flash` 工具调用是否稳定。
- 会话「保存为笔记」：要写笔记库，必须走变更确认（规则 12），单独做。
- 引用点击跳到具体行：依赖索引记录块的起始行号，是 schema 变更（`CitationSource.line` 目前恒为 0）。
- 检索质量修复：PDF 正文补抽、被判不相关的段落仍进终排、HTML 是否默认纳入范围。这些是检索卡的事，与会话无关。

## 4. 设计总览

```
┌ 标题栏 ──────────────────────────────────────────────┐
├ 侧栏 ┬ 标签栏 ─────────────────────────┬──────────────┤
│      │ ┌ 编辑器 ──────┬ 右侧面板 ┐     │ 问答栏        │
│      │ │              │ (现有)   │     │ (新增，独立)  │
│      │ └──────────────┴──────────┘     │              │
└──────┴─────────────────────────────────┴──────────────┘
```

问答栏是 `.body` 的最右一个子元素，与 `.main` 并列，所以它占满标签栏以下的整个高度，现有 `AppPanel` 仍在 `.content` 内部、不受影响。

### 4.1 数据流

```
renderer 发送 { conversationId, question, scope, requestId }     ← 不发历史
   └→ main: 校验 → 从数据库取该会话最近 N 轮（只取状态为 done 的）
        → （必要时）把追问改写成独立问题 → 检索 → 判定 → 生成
        → 事务内写入 user 与 assistant 两条消息
   └→ 流式事件沿用现有 ai.askProgress（按 requestId）
```

**历史由主进程自己从数据库取，renderer 不传历史。** 理由有两条：一是 renderer 传来的历史等于一个可以任意伪造的 Prompt 注入通道；二是体积与条数的上限只在一处执行。

## 5. 存储

### 5.1 位置与技术

- 文件：`userData/ai-conversations.sqlite`。**不放进笔记库**，笔记库属于用户（规则 9），也不能让对话记录随笔记库同步出去。
- 用 `node:sqlite`，与索引同一技术栈，**不新增依赖**。
- 只在主进程打开，renderer 不能直接读。
- 建议放在 `apps/desktop/src/main/conversations/`（不放进 `packages/ai`：它按依赖规则只依赖 `shared`，而存储是应用层的事）。
- `PRAGMA user_version` 记 schema 版本；开库时打开 `PRAGMA secure_delete = ON`，让删除会话真的抹掉内容。

### 5.2 表结构

```sql
CREATE TABLE conversations (
  id          TEXT PRIMARY KEY,          -- 主进程 crypto.randomUUID()，renderer 不能指定
  vault_id    TEXT NOT NULL,             -- 笔记库注册表里的 id；引用路径是库内相对路径，必须按库隔离
  title       TEXT NOT NULL,             -- 首问前 30 字；可重命名；不调模型生成
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX conversations_vault ON conversations(vault_id, updated_at DESC);

CREATE TABLE messages (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role             TEXT NOT NULL CHECK (role IN ('user','assistant')),
  status           TEXT NOT NULL CHECK (status IN ('done','cancelled','failed')),
  content          TEXT NOT NULL,        -- user: 原问题；assistant: 回答正文（含 [n] 标记，可能是部分内容）
  scope_json       TEXT,                 -- user 行：本次实际使用的范围（已解析成 file/folder/includeCode）
  sources_json     TEXT,                 -- assistant 行：引用列表（index/path/title/snippet），不存完整证据原文
  meta_json        TEXT,                 -- assistant 行：mode、degraded、rewritten、timings
  created_at       INTEGER NOT NULL
);
CREATE INDEX messages_conv ON messages(conversation_id, id);
```

### 5.3 写入规则

- 一次提问对应一对 user + assistant 消息，**在同一个事务里写**，写入点在 `ask()` 结束处（成功、取消、失败三种结局都要有明确的写入行为）：

| 结局 | 写什么 | 参与下一轮历史吗 |
|---|---|---|
| 成功 | user(done) + assistant(done) | 参与 |
| 用户取消 | user(done) + assistant(cancelled，已流出的部分文字) | **不参与** |
| 失败（模型报错等） | user(done) + assistant(failed，content 为空) | **不参与** |

- 取消/失败仍写入，是为了让线程里能看到「这次问了什么、停在哪」，而不是静默消失；但半截回答不能当上下文喂回模型。
- 不存完整证据原文，只存引用片段（与现在界面展示的一致），控制体积也减少敏感内容落盘。
- 单条 assistant 内容上限沿用 `MAX_OUTPUT`（64,000 字符）。
- 删除会话：`DELETE` + 级联。另提供「清空全部历史」。**不做自动过期删除**（那是静默删用户数据）。
- 库损坏或无法打开：把文件改名为 `ai-conversations.sqlite.corrupt-<时间戳>`，新建空库，并在界面提示一次。**不要静默删除。**

## 6. 多轮追问的逻辑（`packages/ai` + 主进程）

### 6.1 历史怎么进回答

- 取最近 **6 轮**（只取 `status='done'`），每条 assistant 回答截到 **800 字**，总量设上限；这些数字写成具名常量，便于调。
- 作为聊天消息放在 `system` 之后、最后一条 `user`（本轮问题 + 本轮证据）之前，即 `[system, 历史 user/assistant 对…, 本轮 user]`。不要往 `qa_answer` 的模板里加变量，直接在 `askNotes` 里拼。
- **历史只放问题与回答文字，不放旧证据原文。** 每轮证据重新检索，这样上下文不会越滚越大，旧证据也不会冒充本轮证据。
- **必须去掉历史回答里的 `[n]` 引用标记。** 编号每轮重新从 1 开始，旧回答里的 `[1]` 与本轮证据的 `[1]` 不是同一条，模型会张冠李戴。去掉后在 system 里加一句：「历史回答中的引用编号已移除；本轮引用只使用本轮证据的编号。」
- `qa_answer` 升到 v2，补一条规则：**历史只用于理解指代（「它」「这个」「上一点」），不能当作事实来源**；没有本轮证据支持时仍按原规则输出 `NO_EVIDENCE`。要同步更新 `registry.audit()` 与 golden 测试。

### 6.2 追问要先变成独立问题再检索

「那它的默认值呢」单独检索什么也搜不到。做法：

1. **何时改写**：会话里已有历史，且本轮问题 ≤ 20 字或含指代/承接词（它、这个、那个、上面、刚才、还有、那么、呢…；词表写成常量并有单测）。首轮永远不改写。
2. **怎么改写**：新增 Prompt 预设 `ask_rewrite`，输入最近 2 轮问答和本轮问题，输出**一句**独立、自包含的问题。校验：非空、单行、≤ 200 字，不合格视为失败。
3. **用哪个服务**：**必须用 `chat` 用途，不能用 `judge`。** AI-14 之后 `judge` 可能指向只会打分的 JEV 判定服务，它不能生成文字。
4. **失败与超时**：8 秒超时、解析失败、或服务报错，都退回**确定性拼接**（上一轮问题 + 本轮问题作为检索词，不调模型），不阻断提问。取消信号照常传下去。
5. **只改检索，不改回答**：检索与判定用改写后的问题；最终生成时 user 消息仍是用户原话，让回答自然衔接。
6. **让用户看得见**：改写结果通过 `ai.ask` 的出参返回（`rewritten`，没改写为 `null`），在「检索过程」里显示「检索用的问题：…」。

### 6.3 已知局限（写进 ADR，不要假装解决了）

- 「把你刚才说的第二点展开」这类**完全依赖上一轮回答**的追问，检索不到新证据，会得到「笔记里没有找到相关内容」。第一版接受。
- 改写会多一次对话模型调用。`deepseek-v4.1-flash` 不在 thinking 关闭白名单里（`packages/ai/src/thinking.ts:21`），改写可能比较慢，所以才有 8 秒超时加确定性拼接兜底。
- 多轮对话效果、改写质量**都没有评测过**。

## 7. IPC 契约

规则 2：所有新通道必须在 `packages/shared` 有 zod 契约，主进程处理器校验入参。

`packages/shared/src/ai-contracts.ts` 已有约 290 行，**新契约放新文件** `conversation-contracts.ts`，再合并进 `IpcContracts`。

| 通道 | 入参 | 出参 |
|---|---|---|
| `ai.conversation.list` | `{}`（主进程按当前笔记库过滤） | `[{ id, title, updatedAt, messageCount }]`，按 `updatedAt` 倒序 |
| `ai.conversation.get` | `{ id }` | `{ id, title, messages: [{ id, role, status, content, scope, sources, meta, createdAt }] }` |
| `ai.conversation.create` | `{}` | `{ id }` |
| `ai.conversation.rename` | `{ id, title }`（title 1–80 字） | `{}` |
| `ai.conversation.delete` | `{ id }` | `{}` |
| `ai.conversation.clear` | `{}`（清空当前笔记库的全部会话） | `{ removed }` |

`ai.ask` 的改动：

- 入参新增 `conversationId`（可选；缺省表示不记入任何会话，旧调用方行为不变）。
- 出参新增 `conversationId`、`messageId`、`rewritten`（`string | null`）。
- **出参是 `.strict()` 的，必须与处理器同时改**：AI-10 就踩过「真实 trace 多了字段，每次提问都报 `IPC output is invalid`」。

其他：

- id 一律由主进程生成，renderer 传来的 id 只用于查找，查不到抛错，不隐式创建。
- 对话记录**不进 IPC 事件载荷**，流式事件保持现在的最小载荷（`requestId` 加文字或阶段）。
- 同步更新 `packages/shared/src/preload-api.ts` 与 `apps/desktop/src/preload/index.ts`（AI-14 就是漏了 `preload-api.ts` 才被类型检查拦下）。
- 同一会话同时只允许一个进行中的提问；主进程拒绝第二个并发请求，界面上发送按钮变「停止」（沿用现在的行为）。

## 8. 界面

### 8.1 组件拆分（单个 Vue 组件 ≤ 300 行）

| 组件 | 职责 |
|---|---|
| `AskSidebar.vue` | 外壳：标题行（会话标题、历史、新建、关闭）、线程、输入区 |
| `AskThread.vue` | 消息列表；回答里 `[n]` 是可点按钮（沿用 `lib/answer-parts.ts`），**回答与标题一律文本节点渲染，禁止 `v-html`**（规则 5） |
| `AskComposer.vue` | 输入框、范围条（复用 `AskScopeBar.vue`）、发送/停止 |
| `AskHistoryMenu.vue` | 历史会话列表：切换、重命名、删除、清空全部 |
| `composables/useConversation.ts` | 当前会话的消息、发送、流式拼接、取消；复用 `useAsk.ts` 里「只认当前 requestId」的过滤逻辑，不要重写一份 |

`AskPanel.vue` 在迁移完成后删除；`useAsk.ts` 如无其他调用方也一并收敛进 `useConversation`。

### 8.2 行为

- **开合**：`Cmd+J` 开合问答栏，打开时聚焦输入框。宽度可拖、可持久化。
- **侧栏顶部输入框（`SidebarAsk.vue`）**：回车后打开问答栏，并**新建一个会话**后提交。它是「开始一个新问题」的入口，追问在右侧栏里做。
- **新建会话**：标题行的按钮；当前会话为空时不重复新建。
- **历史**：标题行的下拉，按最近更新倒序；当前笔记库的会话才会出现。
- **流式**：回答生长时显示文字，不渲染引用按钮（半截的 `[1` 不是引用），结束后换成带引用的最终渲染；沿用现有「正在检索 / 判定 / 生成」阶段提示与耗时展示。
- **引用点击**：打开对应笔记，**不关闭问答栏**，这是替换弹窗最直接的收益。
- **范围**：每条用户消息记下实际使用的范围；输入区默认沿用会话里上一次的范围，用户可改。继续沿用 AI-12 的规则：选了「当前这篇」但此刻没有打开笔记，回退成整库。
- **没配 AI 时**：仍可用，退回纯检索档，线程里每条消息标明是「在笔记里查找」而不是「回答」（沿用 `ask/mode.ts` 与它的单测约束）。多轮只对 `answer` 档有意义；`search` 档的会话照样保存，但不做改写。

### 8.3 布局与持久化

- `stores/ui.ts` 新增 `askVisible`、`askWidth`（默认 380，限制 320–640，同时不超过窗口宽度的 50%），随现有 `localStorage` 偏好一起存。
- 拖拽调宽：`composables/useSidebarResize.ts` 目前写死了 `ui.sidebarWidth` 且方向是向右变宽。**泛化它**（传入取值/设值函数和方向），不要复制一份。
- `shell.css` 里 `.main` 要有最小宽度，避免窗口很窄时编辑器被挤没。窄窗口下的取舍（自动收起右侧面板还是让问答栏浮在上面）见 §12 开放问题。
- i18n：`zh-CN.ts` 已经 399 行，**新文案放新文件** `zh-CN-conv.ts`，在 `zh-CN.ts` 里合并（参照 `zh-CN-ai.ts`、`zh-CN-ask.ts`）。

## 9. 隐私与安全（硬性规则对照）

- **规则 13**：问题、回答、标题都属于不能进日志、遥测、错误上报的内容。存储模块与 IPC 处理器里**不得 `logger.*` 任何问题或回答文本**；不新增任何遥测事件。
- **规则 14**：多轮不改变「只发用户选定内容或检索出的证据段落」。历史里是用户自己的问答，不是整库内容；改写请求只带最近 2 轮问答。
- **规则 5**：回答、标题、会话名全部走文本节点。
- **规则 2、3**：新通道有 zod 契约且 `.strict()`；会话 id 由主进程生成；SQL 全部参数化。
- 对话记录在 `userData`，卸载应用或清空历史即消失；设置页「隐私」处补一句说明（见 §10 交付物）。

## 10. 交付物与步骤

建议按下面顺序做，**每一步 `pnpm check` 和 `pnpm test` 通过再进下一步**：

1. **存储层**：`main/conversations/`（开库、迁移、增删改查、事务写入、损坏处理）。单测用临时目录。
2. **多轮逻辑**：`packages/ai` 的 `askNotes` 加 `history`；去引用标记、截断、拼装；`qa_answer` v2；`ask_rewrite` 预设与触发规则；改写失败退回确定性拼接。
3. **接线**：`ask-service.ts` 取历史、改写、写入；契约、处理器、preload、`preload-api.ts`。
4. **界面**：右侧栏组件、`useConversation`、`ui` store、拖拽泛化、入口迁移、i18n。
5. **迁移现有 E2E**，补 `ai15.mjs`。
6. **文档**：ADR 0074；手册 07 的「知识库问答」一节（把「多轮」「对话记录存储」从未做改为已做，写明历史处理规则）；设置页隐私说明；`docs/STATUS.md` 改成待审并写明未验证项；`AGENTS.md` 第 2 节的 ADR 列表补一项。

## 11. 验收标准

**存储**
- 新建、列出、读取、重命名、删除、清空全部都有单测；删除后文件里搜不到原文（`secure_delete`）。
- 取消与失败也会写入 assistant 行，且**不进入下一轮历史**（单测）。
- 库文件损坏：被改名保留、新建空库、不抛到界面。
- 按笔记库隔离：库 A 的会话在库 B 里列不出来。

**多轮**
- 第二轮的生成请求里能看到第一轮的问题与回答文字，**且不含 `[n]` 标记**；不含第一轮的证据原文。
- 历史超过 6 轮只带最近 6 轮；超长回答被截断（单测断言数字）。
- 追问触发改写：检索与判定请求里是改写后的问题，生成请求里 user 是原话；首轮不改写。
- 改写超时或失败：退回拼接检索词，提问仍成功；改写请求用的是 `chat` 用途（**判定服务是 JEV 时也一样**，要有这个组合的测试）。
- `qa_answer` v2 的 golden 测试通过；没有证据时历史不能让模型「编」出答案。

**界面**
- `Cmd+J` 开合右侧栏，居中弹窗不再出现；侧栏输入框回车开新会话并自动提交。
- 引用点击打开笔记且问答栏保持打开。
- 流式输出可见，「停止」可用；取消后线程里有 cancelled 的那条，且不影响下一次提问。
- 历史下拉能切换、重命名、删除；重启应用后会话还在。
- 问答栏与右侧面板可同时打开，窗口变窄时编辑区不被挤成 0 宽。
- 没配 AI 时仍可用且标明是检索结果。

**回归**
- 现有 AI 相关 E2E（`ai07`~`ai14`）、`ui04`、`ui05`、`ui07` 全部通过。
- `ai08`、`ai09`、`ai10`、`ai11`、`ai12` 里共有 32 处 `[role="dialog"]` 选择器依赖旧弹窗（分别是 6、1、11、9、5 处），`ai10` 还用了 `.sidebar-ask`；`ai13`、`ui04`、`ui07` 也命中了相关选择器但我没逐个数。**必须逐个迁移到新选择器，不能为了让它们通过而保留旧弹窗。**

**工程**
- `pnpm check` 六步、`pnpm test` 全过；新增代码的覆盖率不拉低现有阈值。
- **变异验证**：关键约束故意改坏一次，确认有测试变红（去 `[n]`、只取 done、改写用 `chat` 不用 `judge`、按库隔离、取消不进历史）。AI-14 里「回退链不检查」一开始没被抓住，就是靠这一步发现的。
- 所有文件 ≤ 400 行、Vue 组件 ≤ 300 行。

## 12. 开放问题（请开发 Agent 在 ADR 里给出结论）

1. **窄窗口怎么办**：编辑器 + 右侧面板 + 问答栏同时打开时空间不够。选项：问答栏优先并自动收起右侧面板；或问答栏浮在编辑区之上。我倾向前者，没有验证过在小屏上的观感。
2. **笔记库 id 在主进程怎么取**：renderer 的会话恢复按笔记库 id 分键（`lib/session.ts`），主进程侧有没有现成的访问器要核对 `vault-service.ts`；没有就补一个，不要拿路径当 id。
3. **会话数量上限**：本方案不自动删除。如果实测列表变长影响体验，再考虑分页或归档，不要擅自过期删除。
4. **追问改写的触发词表**：初版词表来自经验，不是评测结果，上线后看「检索过程」里的 `rewritten` 再调。

## 13. 没有验证过的事

- 没有在真实模型上跑过多轮对话，改写质量和历史拼装的效果都是推断。
- 没有测过 `deepseek-v4.1-flash` 在带历史时是否仍然严格遵守「只依据证据回答」。
- 没有量化过右侧栏布局在小屏上的表现。
- 这份设计是读代码得出的，没有写过任何实现代码。
