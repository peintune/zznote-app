# 0008 SPK-4 `node:sqlite` FTS5：可用，但 contentless 表与片段高亮要改设计

- 状态：已接受
- 日期：2026-11-14
- 关联：M0-04 / SPK-4，手册 `03-storage.md` 第 65–103 行、08 第 44–47 行、12 的 IDX-01 / RET-01

## 背景

手册 03 的索引 schema 依赖 `node:sqlite` + FTS5：`chunks_fts` 用 `content=''`（contentless）+ `unicode61`，`files_trgm` 用 `trigram`，并要求 WAL、增量索引、1 万篇 60 秒建完。手册 08 还要求「结果显示片段并高亮（FTS5 的 `snippet()`）」。SPK-4 要验证这些在 Electron 44 主进程与 worker 里是否真能跑，以及手册 11 提到的 SQLite 版本差异（本机宿主 Node 22 与 Electron 内置 Node 24 不同）。

## 决定

1. **`node:sqlite` + FTS5 方案可行，继续采用**。Electron 44.11.3 内置 Node 24.22.2 / SQLite **3.53.4**，宿主 Node 22.22.2 / SQLite **3.51.2**；四个运行时（宿主 Node 主进程 / worker、Electron 主进程 / worker）18 项检查结果完全一致，`import 'node:sqlite'` 均成功且**不需要 `--experimental-sqlite`**。手册 03 的两条建表语句原样可执行，三列加权 `bm25(chunks_fts, 4.0, 2.0, 1.0)` 与 OR MATCH 均正常。
2. **`chunks_fts` 改掉 `content=''`**：增量索引必须能删除旧块，而实测 contentless 表 `DELETE` / `UPDATE` 直接报错 `cannot DELETE from contentless fts5 table`。改为 `contentless_delete=1`（实测建表 + DELETE 成功），或改用外部内容表 `content='chunks'`。二选一由 IDX-01 在真实增量场景下定，但**不能保留纯 `content=''`**。
3. **片段与高亮不再依赖 FTS5 `snippet()` / `highlight()`**：实测在 contentless 表上这两个函数**不报错但静默返回 `null`**（`[{"s":null}]`），比抛异常更危险。改为从 `chunks.text` 原文按命中词自行生成片段与高亮（用 `ProseMirror Decoration` / 文本节点，符合规则 5）。
4. **`files_trgm` 保留 trigram，但中文短查询要降级**：实测 `"eact"` 命中 `React.md`（RET-01 验收项通过），中文 **两字**子串「知周」MATCH 返回 `[]`（trigram 至少 3 字符）。中文文件名模糊匹配需补 `LIKE '%xx%'` 路径或前缀策略。
5. **预分词 `seg` 列不可省**：实测 unicode61 对未分词的中文整句只产生 1 个 token，`MATCH '生命'` 命中 0、整句才命中 1，印证 ADR 0005 的结论。
6. **索引库版本要绑定 SQLite / 分词版本**：宿主与 Electron 的 SQLite 小版本不同（3.51.2 vs 3.53.4），`PRAGMA user_version` 的判定里要包含运行时来源；跨平台恢复索引库时宁可重建（索引不是数据源）。

## 备选方案

| 方案 | 结果 |
|---|---|
| 保留 `content=''` + 每次重建整张 FTS 表 | 能跑但违背「增量索引、1 秒搜到新内容」，重建成本随笔记数增长 |
| 用 `snippet()` / `highlight()` 做高亮 | 实测返回 `null`，功能直接失效 |
| 引入 `better-sqlite3` / `sql.js` 等第三方 SQLite | 需要原生模块编译或额外 WASM 体积；`node:sqlite` 已实测可用，无必要 |
| 用 trigram 取代中文分词 | 两字中文不命中，不能替代 `seg` 列 |

## 证据

完整矩阵与原始输出见 [`evidence/SPK-4-fts5.md`](evidence/SPK-4-fts5.md)。

- 四运行时 18 项检查均 16 通过 / 2 失败，失败项完全一致：`DELETE` 与 `UPDATE` on contentless table。
- `contentless_delete=1` 建表 + 插入 + `DELETE` 后 `MATCH 'beta'` 计数 = 1，**四个运行时都成功**。
- `snippet(chunks_fts, 2, ...)` / `highlight(...)` 返回 `[{"s":null}]`（语句未抛错）。
- `trigram` 子串：`eact` → `["React.md"]`，`知周` → `[]`，`LIKE '%eact%'` → `["React.md"]`。
- `unicode61` 中文原句：`{"matchWholeSentence":1,"matchSubstring":0}`。
- `pragma compile_options` 过滤 FTS5 得到空数组 —— 该 pragma 不列出 FTS5 编译项，不能作为「FTS5 不可用」的依据；实际建表/查询全部成功。

## 影响

**对手册的修改建议**（本卡范围不含手册，留给 IDX-01 / RET-01 落地时执行）：

- `03-storage.md` 第 89–93 行：把 `content=''` 改成 `contentless_delete=1`（或 `content='chunks'` 外部内容表），并加一句「纯 contentless 表不支持 DELETE/UPDATE，增量更新必须可删」；在 `chunks` 表注释里明确 `text` 列是片段与高亮的唯一来源。
- `03-storage.md` 第 67 行：`user_version` 的判定补上「SQLite 版本 / ICU 版本 / 分词版本」，并注明宿主 Node 与 Electron 内置 Node 的 SQLite 小版本不同（3.51.2 / 3.53.4）。
- `08-retrieval-sag2.md` 第 46 行：把「显示命中片段并高亮（FTS5 的 `snippet()`）」改成「从 `chunks.text` 生成片段并高亮；FTS5 的 `snippet()`/`highlight()` 在 contentless 表上返回 null，不可用」。
- 第 47 行补一句：`files_trgm` 的 trigram 对 ≥3 字符子串有效（实测 `eact` 命中 `React.md`），两字中文需走 `LIKE` 降级。

**对其他卡**：IDX-01 的验收「删掉 `index.sqlite` 后自动重建」「修改一篇 1 秒内能搜到」必须先解决 contentless 删除问题；RET-01 的「eact 命中 React.md」已提前实测通过，「中文长句查询能查到结果」依赖 ADR 0005 的分词；MCP-01 复用索引包时要在 MCP 进程里复测 `node:sqlite` 可加载性（本卡只测了 Electron RUN_AS_NODE 主进程与 worker）。

## 遗留与风险

- **未验证**：磁盘库 WAL、并发读写、1 万篇性能（本次全部用 `:memory:`）；打包后 asar 内 `node:sqlite` 是否仍可加载；`contentless_delete=1` 的空间回收表现。这些是 IDX-01 / MCP-01 开工前的必测项。
- `node:sqlite` 在 Node 24 仍属实验性 API，Electron 大版本升级时要重新跑本卡脚本。
- 本卡只改 ADR、不改代码与手册；schema 的实际修改由 IDX-01 落地，期间手册 03 仍写着 `content=''`，属于已知待修项。
