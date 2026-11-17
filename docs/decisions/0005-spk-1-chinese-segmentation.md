# 0005 SPK-1 中文分词：坚持 `Intl.Segmenter`，不引入 jieba-wasm

- 状态：已接受
- 日期：2026-11-14
- 关联：M0-04 / SPK-1，手册 `03-storage.md` 第 100–101 行、08 第 43 行、12 的 IDX-01

## 背景

手册 03 决定用 `Intl.Segmenter('zh', { granularity:'word' })` 统一 `segment()`，把结果用空格连接存进 `chunks.seg`，并标注「**需验证（M0 小实验）**：Electron 主进程和 worker 里中文词典分词是否可用（取决于 ICU 是否完整）。如果不可用，备选方案是 `jieba-wasm`，必须用同一份词典」。

两个待答问题：(1) Electron 44 的 ICU 是否完整、主进程/worker/开发机 Node 是否给出**相同**分词；(2) 如果可用，分词质量是否差到必须换成 jieba。一致性比绝对精度更重要，因为索引侧与查询侧必须用同一函数（sag2zh「诚实边界」第 2 条就是因为两侧词典不对齐）。

## 决定

1. **维持 `Intl.Segmenter('zh', { granularity: 'word' })` 作为全项目唯一的 `segment()` 实现**，不引入 `jieba-wasm`，不引入任何词典文件。放在 `packages/index/src/segment.ts`，索引、quick 查询、deep 扩展词、MCP 检索共用。
2. `segment()` 的规范化固定为：过滤 `!isWordLike` → 小写 → 过滤空白与标点 → 过滤单字停用词（`的/与/在/了/和` 等，词表放 `packages/index/stopwords/`）。这条是本次实验新增的：实测输出含大量单字虚词，不过滤会让 OR 查询与 `term_df` 噪声爆炸。
3. **分词实现带版本号**：`segment()` 输出格式变更时，必须同步提升 `PRAGMA user_version` 触发重建索引，避免旧索引与新查询分词不一致。
4. 若 RET-03 评测显示「专名 / 复合词」类题目 Recall@5 明显不足，再开新 ADR 评估切换 jieba，并在同一 ADR 里给出索引重建与两侧词典对齐方案。本 ADR 不预先引入。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| `jieba-wasm@2.4.0`（MIT） | 实测包 **17 MB**（单份 wasm 约 4 MB），要进 `files` 白名单并验证 asar 内 WASM 加载；`cut()` 会返回空格/标点需额外过滤；`npm view time.modified` = 2025-09-17，距今约 14 个月，不满足规则 16「最近一年还在维护」；且引入外部词典后要额外保证 worker / MCP / 评测脚本加载同一份词典 |
| 自写词典或按字切分 | 维护成本高；按字切分会让 OR 查询精度更差，且未被本次实验验证 |
| 用 FTS5 trigram 取代预分词 | trigram 对两字中文子串不命中（见 ADR 0008），不能替代 `seg` 列；只适合文件名模糊匹配 |

## 证据

全部原始输出见 [`evidence/SPK-1-segmentation.md`](evidence/SPK-1-segmentation.md)。

- **一致性**：宿主 Node 22.22.2 主进程 / worker、Electron 44.11.3 内置 Node 24.22.2 主进程 / worker，四组 ICU 均为 **78.2 / Unicode 17.0**，`supportedLocalesOf(['zh','zh-CN','en'])` 全支持，12 个中文样例**逐样例完全一致**。没有退化成按字切分。
- **质量**：词典确实存在且合理（「研究|生命|的|起源」「南京市|长江|大|桥」），但复合词切得比 jieba 碎：「链接」→「链|接」、「人工智能」→「人工|智能」、「全文检索」→「全文|检索」；jieba 分别给出「链接」「人工智能」「全文检索」。
- **jieba 实测**：2.4.0 / MIT / 17 MB / 4 份各 4,015,308 字节 wasm；导出 `cut`、`cut_for_search`、`add_word` 等；在 `worker_threads` 里用 `.cjs` 入口加载成功（`{"cut":["南京市","长江大桥"]}`）。质量优势真实存在，但代价如上。
- 由于本项目把分好词的文本以空格写入 `seg` 列并用 OR 语义查询，**细粒度切分对召回偏有利**（复合词的任一部分都能命中），主要代价是 precision 与 IDF / 扩展词质量，属于可评测、可调权的范围。

## 影响

**对手册 `03-storage.md` 的修改建议**（本卡范围不含手册，留给 IDX-01 落地时执行）：

- 第 100–101 行：删掉「**需验证（M0 小实验）**…如果不可用，备选方案是 jieba-wasm」，改成：

  > - **中文分词**（SPK-1 / ADR 0005 已验证）：使用 `Intl.Segmenter('zh', {granularity:'word'})`，Electron 44 主进程、worker 与开发机 Node 的 ICU 均为 78.2，四组运行时 12 个样例分词完全一致，词典完整可用。过滤 `!isWordLike`、小写、标点与单字停用词后用空格连接存进 `seg` 列。**建索引和查询用同一个 `segment()`**（`packages/index/src/segment.ts`），并用 `user_version` 绑定分词版本，从根上避免两侧词典不一致（sag2zh 教训）。不引入 `jieba-wasm`：实测 17 MB、最近发布 2025-09-17，且需额外保证跨进程同词典。

- 第 101 行后可补一句：`term_df` 只统计过滤停用词之后的词，避免单字虚词污染 IDF（见 08 的扩展词公式）。

**对其他卡**：IDX-01 需把 `segment()` 写成纯函数并加跨运行时一致性测试（可直接复用 SPK-1 的 12 个样例）；RET-01 的「中文长句查询能查到结果」验收要考虑细粒度切分对 precision 的影响；RET-03 评测集应包含「专名/复合词」题目，作为是否升级 jieba 的判据；SPK-4 已证明 unicode61 不做预分词时中文子串 0 命中，进一步说明 `seg` 列不可省。

## 遗留与风险

- 未测 1 万篇规模下两种分词对 Recall@5 与 p95 的影响；结论是「够用且零依赖」，不是「质量最优」。
- Intl.Segmenter 的词典随 ICU 版本升级可能变化 → 必须靠 `user_version` 重建索引，不能只靠代码版本。
