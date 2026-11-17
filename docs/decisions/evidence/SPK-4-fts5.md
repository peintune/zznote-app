# SPK-4 证据：`node:sqlite` FTS5 在 Electron 44 的可用性

日期：2026-11-14。命令：`env -u NODE_OPTIONS node spikes/SPK-4/run.mjs`。完整 JSON 结果在 `/tmp/zz-spike-4/results.json`（临时产物）。

## 运行时矩阵（18 项检查）

| 运行时 | node | sqlite | 成功 | 失败 |
|---|---|---|---|---|
| 宿主 Node 22 主进程（无 flag） | 22.22.2 | 3.51.2 | 16 | 2 |
| 宿主 Node 22 + `--experimental-sqlite` | 22.22.2 | 3.51.2 | 16 | 2 |
| Electron 44 主进程（`ELECTRON_RUN_AS_NODE=1`） | 24.22.2 | 3.53.4 | 16 | 2 |
| Electron 44 worker_threads | 24.22.2 | 3.53.4 | 16 | 2 |

`import node:sqlite` 在**四个运行时全部成功，宿主 Node 22 也不需要 `--experimental-sqlite`**；导出 `DatabaseSync,Session,StatementSync,backup,constants,default`。`pragma compile_options` 里过滤 `/FTS5/i` 得到空数组（该 pragma 不列出 FTS5 编译项），但下面所有 FTS5 语句实际执行成功。

唯一的 2 个失败在四个运行时完全一致：

```
✗ contentless 表 DELETE: cannot DELETE from contentless fts5 table: chunks_fts
✗ contentless 表 UPDATE: cannot UPDATE contentless fts5 table: chunks_fts
```

## 能力矩阵

```
import node:sqlite                               ✓  ✓  ✓  ✓
new DatabaseSync(:memory:)                       ✓  ✓  ✓  ✓
sqlite_version()                                 ✓  ✓  ✓  ✓
FTS5 compile_options                             ✓  ✓  ✓  ✓
chunks_fts 原样建表 (content='' + unicode61 remove_diacritics 2) ✓ ✓ ✓ ✓
插入 3 行预分词文本                                   ✓ ✓ ✓ ✓
bm25(chunks_fts, 4.0, 2.0, 1.0) + OR MATCH        ✓ ✓ ✓ ✓
contentless 表调用 snippet()                       ✓ ✓ ✓ ✓
contentless 表调用 highlight()                     ✓ ✓ ✓ ✓
contentless 表 DELETE                             ✗ ✗ ✗ ✗
contentless 表 UPDATE                             ✗ ✗ ✗ ✗
contentless_delete=1 建表 + DELETE                 ✓ ✓ ✓ ✓
files_trgm 原样建表 (trigram)                       ✓ ✓ ✓ ✓
trigram 子串 "eact" MATCH                         ✓ ✓ ✓ ✓
trigram 中文子串 "知周" MATCH                       ✓ ✓ ✓ ✓
trigram LIKE 优化路径                               ✓ ✓ ✓ ✓
unicode61 未预分词中文原句                            ✓ ✓ ✓ ✓
trigram + detail=none                             ✓ ✓ ✓ ✓
```

注意：`✓` 只表示"语句没抛异常"，**不代表返回了有用的值**，见下节。

## Electron 44 主进程详细输出（关键）

```
✓ import node:sqlite: "DatabaseSync,Session,StatementSync,backup,constants,default"
✓ sqlite_version(): "3.53.4"
✓ FTS5 compile_options: []
✓ chunks_fts 原样建表: "created"
✓ 插入 3 行预分词文本: 3
✓ bm25(chunks_fts, 4.0, 2.0, 1.0) + OR MATCH: [{"rowid":1,"score":-1.0341},{"rowid":3,"score":-0.4818}]
✓ contentless 表调用 snippet(): [{"s":null}]          ← 静默返回 null
✓ contentless 表调用 highlight(): [{"s":null}]         ← 静默返回 null
✗ contentless 表 DELETE: "cannot DELETE from contentless fts5 table: chunks_fts"
✗ contentless 表 UPDATE: "cannot UPDATE contentless fts5 table: chunks_fts"
✓ contentless_delete=1 建表 + DELETE: 1
✓ trigram 子串 "eact" MATCH: ["React.md"]
✓ trigram 中文子串 "知周" MATCH: []                   ← 两字中文不命中
✓ trigram LIKE 优化路径: ["React.md"]
✓ unicode61 未预分词中文原句: {"matchWholeSentence":1,"matchSubstring":0}
✓ trigram + detail=none: "created"
```

## 关键 SQL（手册 03 原样）

```sql
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  title_seg, heading_seg, seg, content='', tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE files_trgm USING fts5(path, title, tokenize='trigram');
CREATE VIRTUAL TABLE cd USING fts5(body, content='', contentless_delete=1, tokenize='unicode61');
CREATE VIRTUAL TABLE zh_raw USING fts5(body, tokenize='unicode61');
```

## 未验证

- 磁盘库的 `journal_mode=WAL`、并发读写与 1 万篇笔记的建索引性能（本次全部用 `:memory:`，属 IDX-01 验收范围）。
- 打包后 asar 内 `node:sqlite` 是否仍可加载（Electron 打包的 fuse / 原生模块限制，属 IDX-01、MCP-01 开工前复测）。
- `contentless_delete=1` 在真实增量重建下的空间回收表现。
