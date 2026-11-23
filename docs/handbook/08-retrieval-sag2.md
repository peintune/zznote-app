# 08 知识库检索：SAG2 免向量方案

## 结论

**主方案用 SAG2 式的免向量检索**：BM25 全文索引，加上大模型判定（JEV），再加上查询期的"段落 → 扩展词 → 新段落"多跳扩展。**v3.0 不做向量化**，但检索接口要预留向量召回通道。评测证明有必要时再加，加的话要写 ADR。

### 为什么选 SAG2，而不是向量化

| 维度 | 向量化 RAG | SAG2 |
|---|---|---|
| 建索引成本 | 每次改笔记都要重新 embedding（本地模型要下载几百 MB；云端要花钱，还要上传内容） | **零模型调用**，只更新 FTS5，毫秒级 |
| 笔记经常改动 | 要维护 embedding 和文本的一致性 | 天然一致 |
| 隐私 | 云端 embedding 要上传全文 | 只有被检索出来的候选段落会发给判定模型 |
| 离线 | 需要本地 embedding 模型 | BM25 完全离线；判定可以用本地模型；没有判定模型时退化为纯 BM25 |
| 多跳问题（A→B→C） | 弱 | 强（论文报告 MuSiQue R@10 86.62%、2Wiki 97.43%、HotpotQA 99.00%） |
| 安装包体积 | 加上模型和向量库，大几百 MB | 零增量（node:sqlite 自带 FTS5） |
| 语义近义（不同说法） | 强 | 偏弱，靠扩展词和判定模型补救 |
| 查询成本 | 低 | 每次查询有 N 次判定调用，需要便宜模型和批量判定 |

**参考资料**：

- 论文：*SAG2: Embedding-Free Multi-Hop Retrieval with BM25 and JEV*，Wu et al.（Zleap AI），arXiv:2610.22588。官方实现基于 SQLite FTS5。
- 中文 PoC：github.com/alitrack/sag2zh（DuckDB + tantivy + jieba）。合成语料上 Recall@5 从 0.533 提升到 0.967。它的"诚实边界"一节要读，下文已经把其中的教训写进设计。
- **需验证**：开工前，负责 RET-02 的 Agent 先读论文全文和官方代码，核对下面的算法细节（尤其是 JEV 的证据配对语义和停止条件），差异写进 ADR。

## 两种检索模式

| 模式 | 用在哪里 | 调用 LLM | 延迟目标 |
|---|---|---|---|
| `quick` 快速搜索 | 搜索框、`[[` 联想、相关笔记、MCP `search_notes` | 否 | 1 万篇笔记时 p95 低于 50ms |
| `deep` 深度检索 | 问笔记、MCP `deep_search` | 是（判定） | p50 低于 6s，p95 低于 15s |

## 切块（建索引时）

- Markdown 切块前清除导入网页的导航、脚本和样式，保留正文行号。切块规则版本纳入索引指纹。
- Markdown 按标题层级切分，每块目标 200–800 字。超长的段落按句子边界再切，相邻块重叠 1 句。
- 每块存 `heading_path`，例如"文件标题 > 二级标题 > 三级标题"。FTS 分三列：`title_seg`、`heading_seg`、`seg`，bm25 权重建议 `bm25(chunks_fts, 4.0, 2.0, 1.0)`，评测时再调。
- frontmatter 里的 tags、aliases 写进 `title_seg`。
- 代码块：保留在块里，但单独标记，扩展词不从代码里取。
- 维护 `term_df` 表（每个词在多少个块里出现），在增量更新时同步维护。
- **IDX-01 的实现取舍**（ADR 0012）：标题切换强制收口成新块，否则短章节会并进上一章节、`heading_path` 变错；代价是短笔记会产生小于 200 字的块。重叠 1 句会让块略超 `maxChars`，无句末标点的硬切片段不重叠。切块是「转纯文本供检索」，不是 ED-01 的 Markdown 往返保真。
- `term_df` 只统计过滤停用词之后的词，按块的唯一词集合 ±1 维护、归零即删除，避免单字虚词污染 IDF。

## 快速搜索算法（quick）

1. 用 `segment(query)` 分词，去掉停用词。词库在 `packages/index/src/stopwords.ts`（IDX-01 改为 TS 常量：worker 会被打进 asar，运行时读不到 `stopwords/*.txt`）。建索引与查询必须用同一个 `segment()`，分词版本绑定索引库指纹。
2. **用 OR 语义查询**：`seg MATCH 't1 OR t2 OR ...'`，按 bm25 排序。不要用 AND，sag2zh 的教训是中文长查询用 AND 几乎查不到东西。IDX-01 已提供最小 OR 原语 `IndexStore.search()`，RET-01 在此基础上做聚合与加权。
3. 加分项：标题完全命中、当前文件夹、最近修改、反向链接多（权重小，可配置）。
4. 结果按文件聚合，**从 `chunks.text` 原文生成命中片段并高亮**（用 ProseMirror Decoration 或文本节点）。实测 FTS5 的 `snippet()`/`highlight()` 在 contentless 表上静默返回 `null`，不可用（ADR 0008）。
5. 同时查 `files_trgm`，处理文件名的模糊匹配和子串匹配（例如 "eact" 命中 "React"）。trigram 只对 **≥3 字符**子串有效：实测两字中文「知周」MATCH 返回 `[]`，中文短查询要降级到 `LIKE '%xx%'` 路径或前缀策略。IDX-01 只写 `files_trgm` 行，查询与降级由 RET-01 实现。

## 深度检索算法（deep，SAG2 式）

```
输入：问题 q，范围 scope，预算 budget = { maxHops: 2, maxJudge: 40, maxCandidatesPerHop: 12 }
context = []                           # 已选中的证据段落（共享上下文）
seen = {}

hop 0:
  C0 = quick 检索(q, scope, top=24)
  （可选）让判定模型把问题改写成 2–3 个查询，分别检索后合并
  scores = JEV(q, context=[], candidates=C0)
  选出 score ≥ τ 的段落加入 context（按分数取 top 4）

hop h = 1..maxHops（context 有新增才继续）:
  seeds = 本轮新加入 context 的段落（最多 top 2–3）
  terms = 扩展词(seeds)：
      对 seeds 分词后算 TF·IDF × (0.5 + 0.5·score/maxScore)
      排除：问题中的词、停用词、单字、df=0、df > 10%·N 的高频词
      取 top 8
  另外加入图谱扩展：seeds 所在笔记的 [[出链]]、反链笔记，以及同标签的笔记（笔记特有的结构，论文里没有）
  Ch = 对每个扩展词做 BM25 检索，再加上图谱邻居里的段落 → 去掉已见过的 → 轮流取，凑够 ≤ maxCandidatesPerHop 个
  scores = JEV(q, context, Ch)
  选出 score ≥ τ 的段落加入 context
  如果判定模型给出 sufficient=true，或者预算用完，就停止

终排：context 里的段落按 (-score, -bm25) 排序，取 top K（默认 8），交给 qa_answer
全过程写入审计记录（trace），供界面展示"检索过程"，也用于评测
```

### JEV 判定（批量，节省成本）

- **一次调用判定多个候选**（listwise）。sag2zh 是一个候选调一次，成本高；它的边界 ③ 还说明，单候选判定会把"看起来冗余、其实必需"的桥接段判成 0 分。
- 输入：问题、已选中的证据（context，截断）、候选列表（编号加文本，每个截断到 600 字）。
- 输出（JSON，用 schema 约束）：

```json
{ "items": [ { "id": 3, "score": 0.0-1.0, "role": "answer|bridge|irrelevant" } ],
  "sufficient": false, "missing": "还缺少的信息（短语）" }
```

- `role=bridge` 表示这个段落本身没有答案，但能连接到下一跳。它要加入 seeds 继续扩展。
- `missing` 字段作为下一跳的额外查询词。这是对论文方法的扩展，需要评测验证是否有效。
- 判定模型用 `purpose=judge`（07）：便宜模型，temperature=0，关闭 thinking。解析失败重试 1 次；还失败就把这批候选按 bm25 分数降级处理，并在 trace 里记录。
- **降级**：没有配置任何 AI（没有自备 Key，也没有托管余额），或者离线时，deep 模式退化为 quick 结果加上一跳纯词法扩展，并在界面上提示。
- **判定失败必须抛错，不得返回「全部相关」**（AI-10，ADR 0063）：判定器解析失败重试 1 次后仍失败就抛错，由 deep 走降级并把 `trace.degraded` 置真，界面才能提示「本次为快速检索」。返回「全部相关 + sufficient」会让失败的检索看起来像正常结果。

### 成本估算（每次深度检索）

大约 3 次判定调用，每次约 12 个候选 × 600 字 ≈ 每次 6–8k 输入 token，总共约 20–25k 输入 token、1k 输出 token。用便宜模型时，每次几分钱人民币。托管计费按真实用量结算（07）。

## 实现状态：RET-02 已完成（ADR 0036）

`packages/retrieval/src/deep/` 实现了上面的算法。四处与手册原文不同，都已记录原因：

| 手册原文 | 实现 | 原因 |
|---|---|---|
| 终排从 context 取 top K | 终排从**所有检索到的段落**取，context 只作「下一跳窗口」 | 混用会让多跳题的多篇 gold 被 `contextTop` 截掉，评测实测 deep 反而低于 quick |
| `df > 10%·N` 排除高频词 | `max(10%, 3/总块数)` | 小库里 10% 会把**所有**扩展词过滤掉（2 块库中 df=2 即 100%），多跳直接失效 |
| 判定结果 `sufficient=true` 就停 | 有 `bridge` 时再扩一跳 | 保守化处理；模型说「够了」但有桥接段往往意味着没意识到还能扩 |
| 无 AI 时降级为 quick + 一跳 | 判定**临时失败**也降级（按 BM25 保守分） | 用户要结果不要弹窗 |

四个自研项做成了 `Ablations` 开关，RET-03 可逐个关闭做消融：`finalRescore`（论文有）、`useMissing`、`graphExpansion`、`listwise`（后三个论文无）。

`pnpm eval:retrieval -- --dataset synth-zh --mode deep --stub-judge` 可验证管线；真实效果需配真模型。

## 接口（packages/retrieval）

```ts
interface Retriever {
  quick(q: string, opts: { scope?: Scope; limit?: number }): Promise<Hit[]>;
  deep(q: string, opts: { scope?: Scope; budget?: Budget; judge: JudgeFn; signal?: AbortSignal }): Promise<{ evidence: Evidence[]; trace: Trace }>;
}
// 预留：CandidateSource 接口，召回来源可以插拔：bm25 | graph | (future) vector
interface CandidateSource { id: string; fetch(queryTerms: string[], q: string, k: number): Promise<Candidate[]> }
```

`retrieval` 包**不依赖 Electron**，这样 MCP 进程和评测脚本都能直接用。

## 评测（eval/）—— 改检索的 PR 必须附上评测结果

- `eval/retrieval/datasets/`：
  1. **中文合成多跳集**：参考 sag2zh 的思路，扩充到 300 段以上、30 题以上。
  2. **真实笔记集**：从作者自己的笔记中脱敏，人工标注 50 题，包括单跳、多跳、需要近义词三类。
  3. （可选）MuSiQue、HotpotQA 子集的中文翻译版。
- 指标：Recall@5、Recall@10（证据级）、二跳召回率、平均判定次数、平均 token 数、p50/p95 延迟。
- 基线：quick（纯 BM25）。deep 必须在多跳题上**明显**优于基线，同时近义词题不能退步。
- **决定是否加向量**的条件：如果"需要近义词"这类题的 Recall@5 比 BM25 + 扩展低 15 个百分点以上，就开任务卡评估加入可选的本地 embedding（sqlite-vec + 小型中文 embedding 模型，作为可选插件下载），作为 `CandidateSource` 接入。
- 命令：`pnpm eval:retrieval -- --dataset synth-zh --judge <provider>`。输出写到 `eval/runs/<时间戳>/`，**不提交到仓库**。

**RET-03 已实现评测框架**（ADR 0033），细节见 `eval/retrieval/README.md`：

```bash
pnpm eval:retrieval -- --dataset synth-zh              # 合成集 + quick 基线
pnpm eval:retrieval -- --dataset synth-zh --compare    # 与上次 run 对比，未达标退出码 1
pnpm eval:retrieval -- --vault ~/我的笔记库 --dataset real-zh
```

- 合成集**现场生成**（460 篇 / 33 题，确定性），不落进仓库；真实集 `real-zh` 需人工标 50 题。
- 指标：Recall@5/10、**Coverage@10**、二跳召回、p50/p95。多跳题必须看 Coverage——只看 Recall 会把「捞到一篇但漏掉答案段」算成满分。
- 验收门槛写成常量：多跳 Recall@10 ≥ +10 个点、近义词 Recall@10 退步 ≤2 个点。
- **quick 基线实测**：单跳 100%、多跳 Coverage 94.9%、近义词 12.5%，合计 78.8%。
- 注意：这个 12.5% **不能直接用来支持「加向量」**。手册的判据是「BM25 + 扩展词」对比「BM25」，要等 RET-02 的 deep 出来后才能做有效对比。
