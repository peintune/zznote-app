# 0017 RET-01 快速搜索：文件聚合 + trigram 长度降级 + 一个面板两种模式

- 状态：已接受
- 日期：2026-11-15
- 关联：RET-01，IDX-01（索引 schema）、手册 `08-retrieval-sag2.md`、ADR 0012

## 背景

IDX-01 交付了 `store.search()`——一个最小的 OR 语义 BM25 检索原语，并在注释里写明：

> 供 IDX-01 验收使用的最小 OR 检索原语；RET-01 会在此基础上做文件聚合、加分项、`files_trgm` 子串与片段高亮。

RET-01 要做的正是这三件，外加 UI：`Cmd+P` 快速打开、`Cmd+Shift+F` 全文搜索。

## 决定

### 1. 文件聚合在应用层做，不在 SQL 里 GROUP BY

`searchFiles()` 先按 BM25 取最多 `limit × 6` 的**块**，再按 `path` 聚合。

为什么不在 SQL 里做：聚合后要保留「最高分的块」和「最多 3 条不同片段」，SQL 里要窗口函数 + 多次回查，可读性差且难测。应用层一次 Map 遍历就能完成，且 `aggregateByFile` 是纯函数，能单测。

**排序分 = -BM25 + 加分**：SQLite 的 `bm25()` 返回负数且越小越相关，取反后变成「越大越好」，与加分同向。

### 2. 加分项按手册 08，只做两条

| 条件 | 加分 |
|---|---|
| 标题**完全等于**查询词（忽略大小写） | +3 |
| 文件名**包含**查询词 | +2 |

手册 08 还提到「当前文件夹」「最近修改」「反向链接多」三条。**本卡没做**：

- 「当前文件夹」需要知道「用户现在在哪」，属于 UI 状态，且与「找一篇文件」的意图弱相关；
- 「最近修改」会让搜索结果随使用时间漂移，难以解释，且 `files.mtime` 已有，加的时候要重跑评测；
- 「反向链接多」依赖 `links` 表统计，属于 RET-02 的图谱扩展。

这些都是**加分项而非召回项**，不影响「能不能搜到」，留给 RET-02 与 RET-03 的评测来决定是否值得加。

### 3. trigram 对两字中文降级为 LIKE

`files_trgm` 用 `tokenize='trigram'`，**长度 < 3 的串无法命中**。中文两字词（「笔记」「专利」）是最常见的查询，必须降级：

```
trimmed.length >= 3  → files_trgm MATCH '"<query>"'
否则                  → files LIKE '%<escaped>%' ESCAPE '\'
```

LIKE 分支要转义 `%` `_` `\`，否则用户输入 `%` 会把全库匹配出来。

### 4. 一个面板承载两种模式

`QuickSearch.vue` + `useQuickSearch`：`Cmd+P` 进 `files` 模式，`Cmd+Shift+F` 进 `full` 模式，`Tab` 切换。

为什么合并：交互骨架完全一样（输入 → 结果列表 → ↑↓ → 回车打开 → Esc 关闭），差异只在数据源与结果渲染（后者带片段与高亮）。分成两个组件会重复 80% 的键盘逻辑。

`SearchResults.vue` 只负责「怎么画」，`QuickSearch.vue` 只负责「怎么交互」，`useQuickSearch` 管状态与请求。

### 5. 请求防抖 180ms

每次按键都打 worker 会让长文档搜索卡顿。180ms 是「打字停顿」与「响应及时」的折中；回车会立刻 `confirm()` 而不等防抖。

### 6. `files` 模式先列全部文件

`open('files')` 先 `listPaths(500)`，用户不输入也能直接上下选。这比「空列表等输入」更符合 `Cmd+P` 的肌肉记忆（VS Code / Obsidian 都是这样）。

索引未就绪时 `listPaths` 会失败，面板显示错误但**不阻止继续输入**——用户可能只是想搜一下看看。

### 7. 高亮区间来自分词结果，不来自 SQL

`highlightRanges(text, terms)` 用**分词后的词**在原文里做不区分大小写的 `indexOf`，合并重叠区间。

不用 FTS5 的 `snippet()` / `highlight()`：ADR 0012 已记录 `contentless` 表上这两个函数**静默返回 null**。自己做还能控制「单词最多标 50 处」的上限。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| SQL 里 GROUP BY 聚合 | 要窗口函数 + 多次回查，可读性与可测性都差 |
| 用 FTS5 `snippet()`/`highlight()` | `contentless` 表上返回 null（ADR 0012 实测） |
| 两字中文也走 trigram | tokenize='trigram' 对 < 3 的串无法命中，必然搜不到 |
| 拆分两个搜索面板 | 80% 键盘逻辑重复 |
| 加分项全做（含最近修改/文件夹） | 加分只影响排序不影响召回，且会让结果难以解释；留给 RET-03 评测决定 |
| 无防抖实时搜 | 每次按键一个 worker 往返，长文档下卡顿 |

## 验收（冒烟）

`apps/desktop/tests/e2e/ui-shell.mjs` 第 7 段（`pnpm test:e2e`）：

1. ✅ 等索引就绪（`index.status` 的 `ready === true` 且 `files > 0`）
2. ✅ `Cmd+P` 打开面板，输入 `note` → 文件名结果 > 0
3. ✅ `Tab` 切全文模式，输入「正文」→ 出现 `.palette .hit`，片段含「正文」
4. ✅ 回车打开第一个结果 → 面板关闭、出现 `.tab.active`

另外 `pnpm test` 41 文件 383 测试、`pnpm check` 六步全绿。

## 影响

**对 IDX-01 的实现补充**：`packages/index` 新增 `result.ts`（`highlightRanges` / `aggregateByFile`），`store.ts` 新增 `searchFiles` / `searchFileNames` / `listPaths`，`indexer.ts` 暴露同名异步方法。

**对 IPC**：新增 4 个通道 `index.search` / `index.searchNames` / `index.listPaths` / `index.status`（ADR 0012 的遗留项「renderer `index.*` IPC」由本卡关闭）。

**对其他卡**：

- **RET-02（SAG2 深度检索）**：`CandidateSource` 插件接口可直接包一层 `searchFiles`，加分项与聚合逻辑可复用。
- **RET-03（评测集）**：本卡的分词高亮与双模式结果结构是评测的输入形状。
- **ED-05（双链/反链）**：反链面板可复用 `SearchResults` 的片段渲染。
- **MCP-01（只读 MCP）**：`index.search` 的语义可直接映射成 MCP 的 `search` 工具。

## 遗留与风险

- **加分项只做了 2 条**（见决定 2），其余三条留给 RET-02/RET-03 评测。
- **文件名模式上限 500 条**：`listPaths(500)` 是硬编码。上万文件时用户要输入才能看到全部；`Cmd+P` 的完整实现应该做「按访问频率/最近打开排序」，本卡没做。
- **片段不做前后文裁剪**：直接给整个 chunk 的 `text`（在 UI 里截断 160 字）。真正好用的做法是「以第一个命中为中心取 ±40 字」，留给后续。
- **无搜索结果分页**：全文模式上限 40 条，文件名 50 条。
- **`index.status` 的 `ready` 只表示 worker 已启动**，不表示全量索引完成。首次打开大笔记库时，搜索可能返回部分结果。
- **E2E 只验证了「能搜到」**，没有断言排序质量（这需要 RET-03 的评测集）。
- `meta+key` 的快捷键在 E2E 里是 `Meta+p`（macOS）；Windows/Linux 需要 `Ctrl`，当前测试不覆盖。
