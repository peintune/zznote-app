# 0009 SPK-5 SAG2 核对：论文属实、手册引用的是 v1，且多处算法是本项目自研

- 状态：已接受
- 日期：2026-11-14
- 关联：M0-04 / SPK-5，手册 `08-retrieval-sag2.md` 全文、12 的 RET-02 / RET-03 / AI-05

## 背景

手册 08 第 24 行要求「开工前，负责 RET-02 的 Agent 先读论文全文和官方代码，核对下面的算法细节（尤其是 JEV 的证据配对语义和停止条件），差异写进 ADR」。本卡执行这项核对。

结论前置：**论文、官方仓库、中文 PoC 都真实存在，手册的核心架构没错**；但手册引用的是 **v1**（2026-10-15），当前最新是 **v2**（2026-11-10，标题和术语都改了），而且手册里若干看起来像"论文做法"的细节其实是**本项目自己的设计**。若不澄清，后续 Agent 会把未经验证的自研设计当成论文背书的结论。

## 决定

1. **保留手册 08 的整体架构**：BM25 词法索引 + 判定模型 + 查询期「段落 → 扩展词 → 新段落」多跳扩展、免向量、quick/deep 两模式、trace 审计、无 AI 时降级为纯 BM25 —— 这些与论文 v2 一致（摘要原文："whose only persistent structure is a SQLite lexical index, built without an LLM"、"uses a decision model"、"Terms activated from the top-scoring passages retrieve unvisited passages"）。
2. **必须在手册 08 里把三层来源显式分开标注**：① 论文/官方实现原做法；② sag2zh 中文 PoC 的做法与局限；③ 本项目自研扩展。凡属 ③ 的，标注「需 RET-03 评测验证」，不得写成论文结论。
3. **补正引用与数据**：标注 v1/v2 版本与日期、补官方仓库 URL、补指标限定（1,000 题子集）、补论文的成本与企业级语料增长结论。
4. **保留本项目自研设计，但列为可消融项**：批处理 listwise 判定、`sufficient` / `missing`、`role=bridge`、图谱扩展、本地预算参数、`bm25` 权重 4.0/2.0/1.0 —— 都继续用，但 RET-02 实现时要能单独开关，RET-03 评测要逐项出消融结果。
5. **建议把论文的「最终重打分」补进设计**：论文明确「Earlier candidates are rescored because each was judged before the later hops were retrieved」，且有消融数据；手册现在只按 `(-score, -bm25)` 终排，不重打分，可能把第一跳的桥接段永久判死（这正是 sag2zh 边界 ③ 的失败模式）。
6. **官方实现的代码级核对本卡没有完成**（只核到仓库存在、README 与目录结构），列为 RET-02 的开工前置，不得视为已完成。

## 差异清单

完整 URL、HTTP 状态、原文摘录见 [`evidence/SPK-5-sag2.md`](evidence/SPK-5-sag2.md)。

| # | 手册 08 条目 | 一手资料 | 判定 | 影响与建议 |
|---|---|---|---|---|
| 1 | 论文标题「…with BM25 and **JEV**」、Wu et al. (Zleap AI)、arXiv:2610.22588 | v1 (2026-10-15) 标题确为「…and JEV」；**v2 (2026-11-10) 改为「…and Decision Models」**；作者 Wu Yuchao / Liang XingCheng / Li Guanxian，机构 Zleap AI | **版本过期** | 手册注明「引用 v1，v2 已改称 DM」并给两个日期；JEV 在官方 README/Table 10 里仍是模型名（`jev-1.14 / Noul`），不是算法名 |
| 2 | 「官方实现基于 SQLite FTS5」 | 仓库 https://github.com/Zleap-AI/SAG-Benchmark 存在（MIT，711 路径，含 `sag2/`），README：「SQLite FTS5, BM25 and JEV connect source evidence at query time, with no model calls for indexing」 | **属实，但缺 URL** | 补仓库链接；**代码级核对未完成** |
| 3 | MuSiQue R@10 86.62%、2Wiki 97.43%、HotpotQA 99.00% | 数值正确，但限定为 **1,000-question subsets** | **属实但不完整** | 补限定语；另补论文数据：EnterpriseRAG-Bench 81.12% doc R@10、语料增大 447.5× 时 R@5 相对 BM25 领先从 7.28 → 14.76 点、MuSiQue 成本 USD 4.33 vs SAG 14.85 |
| 4 | 「JEV 判定（批量，节省成本）：**一次调用判定多个候选**（listwise）」；「sag2zh 是一个候选调一次，成本高」 | 论文 §1 原文：「A decision model (DM) scores **one candidate at a time** for a given question, context, and instruction」；共享 context 是已选证据 | **与论文相反** | 论文官方就是**单候选 + 共享上下文**打分；listwise 是本项目为省成本做的改动。手册把单候选归因给 sag2zh 并批评其成本高，方向反了。保留 listwise 但标注为自研、需消融验证；同时补论文的判定指令原文（"Use context only to connect facts; never attribute context facts to the candidate"、"Necessary intermediate identification facts count"） |
| 5 | 停止条件「判定模型给出 `sufficient=true`，或预算用完」 | 论文全文检索 `sufficient` = **NOT FOUND**；实际停止：「stops earlier when no usable lexical expression, unexpanded seed, expansion term, or new candidate remains」，H=2 扩展轮、最多 340 次段落判定 | **项目自研** | 标注为自研；把论文的"资源耗尽"停止条件补进手册作为兜底 |
| 6 | JEV 输出 `{score, role: answer\|bridge\|irrelevant, sufficient, missing}` | 论文用单候选二分类式判定指令，无 role / missing / sufficient 的 JSON schema | **项目自研**（`role=bridge`、`missing` 手册已自认是扩展） | 保留，但 RET-03 要单独验证 `missing` 是否有效（手册第 90 行已提出，仍未做） |
| 7 | 扩展词「TF·IDF × (0.5 + 0.5·score/maxScore)，取 top 8」 | 论文 Eq.2/3：`w_r(d)=0.5+0.5·s_r(d)/max(s_r)` 与手册一致；但 `φ_q(t,d)=(1+log tf(t,d))·I(t)·(1+g_q(t,d))` 还含**句级词频**与**与问题的连接项** `g_q`，seeds 按判定分数取 K=10 而非 BM25 排名 | **手册是简化** | 补公式来源与省略项；本地实现可先简化，但 RET-03 要测 `g_q` 的收益 |
| 8 | `maxHops=2, maxJudge=40, maxCandidatesPerHop=12, hop0 top24, context top4, 扩展词 top8, 候选截断 600 字` | Table 10 / Algorithm 1：`B=100, K=10, L=20, F=5, H=2`，final-round incoming cap 20，最多 340 judgments，`BM25 field weights 2, 2, 1` | **本地有意缩减** | 数值全部不同，属本地笔记库规模下的合理缩减，但必须写明「非论文参数，按本地评测调」；手册 `bm25(4.0,2.0,1.0)` 也不是论文的 `2,2,1` |
| 9 | 终排「按 (-score, -bm25) 取 top K」 | 论文：早期候选在最终轮**随新候选一起重打分**（final rescoring），平局按首次检索 reciprocal rank 打破 | **缺机制** | 建议补重打分（对应 #4 与 sag2zh 边界 ③ 的桥接段误判）；论文消融显示去掉 tentative scores 影响不显著（+0.07 R@10），成本可控 |
| 10 | 「图谱扩展是笔记特有的结构，论文里没有」 | 论文是 passage–term 隐式超图 + 词激活，确无笔记链接图谱 | **正确** | 无需改，保留标注 |
| 11 | 中文 PoC「Recall@5 0.533 → 0.967」、引用边界 ①③ | README 数字属实，但明确写「数字来自开发机私有内网端点…不要外推」；边界共 **6 条** | **部分引用** | 补 ② 分词器不对齐（已在 03 第 100 行体现）、④ 100 docs/10 题无统计显著性、⑤ 裁判是运行时依赖、⑥ PoC 简化；并补「数字不要外推」的警示 |
| 12 | 「决定是否加向量」的 15 个百分点判据 | 论文未给此阈值；相关的是语料增长时 SAG2 相对 BM25 领先**扩大** | **项目自定** | 保留项目判据；可引论文企业级结论作背景，但不要混用为阈值 |

## 影响

**对手册 `08-retrieval-sag2.md` 的修改建议**（本卡范围不含手册，留给 RET-02 落地时执行）：

- 第 20–24 行「参考资料」：写明 v1/v2 标题与日期、三位作者、官方仓库 URL、`1,000-question subsets` 限定、成本与企业级语料增长数据；把第 24 行的「**需验证**」改成「SPK-5 / ADR 0009 已核对论文全文；官方仓库代码级核对仍待 RET-02」。
- 第 49–96 行算法伪代码：在每个自研条目旁加「（本项目扩展，论文无）」；第 80 行纠正对单候选判定的归因；第 86 行的 JSON schema 标注为项目自定义；第 72 行停止条件补论文的资源耗尽兜底。
- 第 66 行扩展词公式补 Eq.2/3 的 `g_q` 项；第 74 行终排补「最终轮重打分」。
- 第 36 行 `bm25(chunks_fts, 4.0, 2.0, 1.0)` 注明「本地权重，论文用 2,2,1，评测时再调」。
- 第 119 行「决定是否加向量」补一句：论文在 447.5 倍语料增长下 SAG2 相对 BM25 的领先是扩大的，本项目的 15 点阈值是独立设定的产品判据。

**对其他卡**：RET-02 开工前必须读 `Zleap-AI/SAG-Benchmark` 的 `sag2/` 源码并写补充 ADR；RET-03 评测集与消融项要覆盖 #4/#5/#6/#7/#9 五个自研点；AI-05 的「证据不足时拒答」与论文的 necessary-evidence 判定语义相关，可复用论文指令措辞。

## 遗留与风险

- 本卡**没有逐行读官方实现源码**（子任务上游超时后由本卡改为论文全文 + 仓库结构核对），所以「算法细节核对」中关于代码的部分只完成到 README/目录级，已在决定第 6 条登记为 RET-02 前置，不宣称完成。
- 论文 v2 是 2026-11-10 更新的，后续若再出 v3，手册引用需重新核对。
- 手册 08 目前仍写着 v1 标题与「需验证」，本卡只写 ADR 与建议，实际改手册由 RET-02 执行。
