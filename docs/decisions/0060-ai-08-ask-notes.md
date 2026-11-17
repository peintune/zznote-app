# 0060 AI-08 问笔记：没有 Key 也必须能用

- 状态：已接受
- 日期：2026-11-16
- 任务卡：AI-08

## 背景

AI-05 的问答管线（检索 → 渲染证据 → `qa_answer` → 解析引用）早就写完了，
但**没有界面**，用户根本用不到。这是「逻辑完成、入口空白」的第二例
（第一例是 AI-07 的相关笔记）。

更麻烦的是：主进程**完全没有接 AI**——没有 `ai.*` IPC、没有 AiService、
没有密钥存储接线。`packages/ai` 的 `AiSettings`（多 provider + 按用途分档 +
safeStorage 加密）写得很完整，但一直是「孤儿代码」。

## 决定

### 1. 两档模式：没配 AI 也要能用

| 模式 | 触发 | 成本 | 输出 |
|---|---|---|---|
| `search` | 没配 AI，或用户强制 | 零 | 命中的段落 + 出处 |
| `answer` | 配了 AI | N 次判定 + 1 次生成 | 带 `[n]` 引用的回答 |

关键理由：**这个功能的一半价值是「把相关段落找出来」**。用户自己读也能
得到答案，配 Key 是「更好的体验」，不是「能不能用」的开关。

如果没配 Key 就报错，等于把一个离线可用的检索功能锁在「先花钱配置」后面。

代价是必须**极其小心地不说谎**：
- `search` 档标题写「在笔记里查找」，不出现「AI」「回答」；
- 结果上方明说「这不是 AI 回答，是原文片段」；
- 空态文案也跟着变（未配置时不承诺「回答会标注出处」）。

这条规矩抽到 `packages/ai/src/ask/mode.ts` 并由 8 条单测守着——
文案很容易在后续改动中被写回去，固化成测试才靠得住。

### 2. 主进程自己开一个只读 indexer

索引 worker 持有 `VaultIndexer`，但**无法跨线程传对象**：deep 检索需要
注入判定函数（`JudgeFn`），而函数不能序列化过 RPC。

两条路：
1. 在 worker 里也放一份 AI 调用 → 密钥要跨线程传，违反「密钥只在主进程」；
2. 主进程自己开**只读** `VaultIndexer` → 检索与生成都在主进程。

选 2。SQLite 的 WAL 模式本来就支持多读一写，两个连接不冲突。

副作用：`ask-service.ts` 要自己算片段（读文件截取），不能直接用 worker 的
`chunks` 表。这对「给人读的一段话」反而更合适——在原文里找第一个命中词
的位置往前取 60 字、往后取 400 字，比「从第 1 个字开始截」有用得多
（长笔记的开头往往是标题与元信息）。

### 3. 判定是一次一批，不是逐条

`JudgeFn` 的契约是批量：给一批候选，返回一批评分。逐条发会让 12 个候选
产生 12 次请求，成本和延迟都不可接受。

判定用 `judge` 用途（`routing.judge` 可以指向便宜模型）——这是省钱的关键，
也是 AI-01 设计多用途分档的初衷。

### 4. 判定解析失败时偏向「相关」

模型输出格式抖动时（少了字段、JSON 没闭合），把候选全部当「相关」。

这个方向与直觉相反，但代价不对称：
- 多给一条证据 → 只是噪声；
- 少给一条 → 可能让回答完全错。

模型漏掉的 id 也要补上，同一个理由。

### 5. `safeStorage` 适配抽成共享模块

`account-init.ts` 已有一份，AI 设置也要加密存密钥。两份重复实现迟早会不
一致，而这类不一致的方向往往是「某一份忘了挡 Linux 的 `basic_text`」，
结果就是**明文落盘**。

抽到 `main/safe-storage.ts`，两边共用。

### 6. 顺带把快捷键抽出组件

`AppShell` 加上 AskPanel 后到 311 行（上限 300）。八个快捷键共 60 行，
抽成 `composables/useShortcuts.ts`。

抽出来还有个好处：它们共享「先判 `metaKey || ctrlKey` 再分派」这个前提，
分散在组件里容易漏掉某个分支的 `preventDefault`（漏了 Cmd+F 就被浏览器抢走）。

## 踩到的坑（都是实测才暴露）

1. **`segment` 不是分词函数**：`segment(text)` 返回空格分隔的字符串，
   `segmentTerms(text)` 才返回数组。而 deep 检索要的 `Segmenter` 是
   `{ segment: (t) => string[], stopwords }` 的对象形状。用错直接导致
   `trace.hops.0.terms` 报「expected array, received string」。
2. **`CitationSource` 的字段是 `snippet` 不是 `text`**：契约与实现不一致，
   类型检查抓到了（`TS2353`）。这类错误在运行时只会表现为「片段是空的」，
   很难查。
3. **renderer 不能 import `@zznote/ai`**：想复用 `askTitleFor()` 时被
   `check:deps` 拦住。规则是对的（ai 含密钥与网络逻辑），改回 i18n +
   在 ai 包里留单测守语义。

## 后果

- 新增 `ai.ask` / `ai.status` 两个 IPC 通道（契约 / preload / preload-api 三处）。
- 新增 `main/ai-service.ts`（配置与队列）、`main/ask-service.ts`（编排）、
  `main/ai-ipc.ts`（转发）、`main/safe-storage.ts`（共享适配）。
- 新增 `renderer/components/AskPanel.vue` + `styles/ask-panel.css`。
- `Cmd+J` 开合（手册 07 指定的快捷键）。

## 验证

- `packages/ai/tests/ask-mode.test.ts` 8 条：模式决策四种组合 + 文案不许越界
  （`search` 档断言不含「问」「回答」）。
- `ai08.mjs` 12 条断言，已加入 `test:e2e`：Cmd+J 开合、未配置时标题不承诺
  AI、明确标注「不是 AI 回答」、段落有原文、检索过程可展开、点出处跳转、Esc 关闭。
- 全仓 1598 通过；E2E 十四套全过。

## 未做（明确的下一步）

- **AI 设置界面**：现在只能通过配置文件配 provider，用户配不了。这是
  `answer` 档真正可用的前提——`AiSettings` 的 `saveProvider/removeProvider/
  setRouting` 都写好了，只缺界面。
- **流式输出**：`queue.submit` 支持 `onText`，但 IPC 是一次性返回。流式要
  改通道形状（事件推送），工作量不小。
- **多轮对话**：`askNotes` 不支持历史，会话记录也未落盘（AI-05 的遗留项）。
- **引用跳转到行**：`CitationSource.line` 恒为 0，因为 `Evidence` 只带
  chunkId。要精确跳行需 IDX-01 在切块时记起始行号（schema 变更）。
