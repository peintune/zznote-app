# SPK-1 证据：中文分词（`Intl.Segmenter` vs `jieba-wasm`）

日期：2026-11-14。所有输出均为本机实测，未凭记忆推断。

## 运行时

| 运行时 | node | electron | ICU | Unicode |
|---|---|---|---|---|
| 宿主 Node 主进程 | 22.22.2 | — | 78.2 | 17.0 |
| 宿主 Node worker_threads | 22.22.2 | — | 78.2 | 17.0 |
| Electron 44 主进程（`ELECTRON_RUN_AS_NODE=1`） | 24.22.2 | 44.11.3 | 78.2 | 17.0 |
| Electron 44 worker_threads | 24.22.2 | 44.11.3 | 78.2 | 17.0 |

启动命令（宿主注入了 `ELECTRON_RUN_AS_NODE=1` 与 `NODE_OPTIONS`，实验里显式清理）：

```bash
env -u NODE_OPTIONS node spikes/SPK-1/run.mjs
```

`run.mjs` 在 4 个上下文执行同一个 `probe-core.mjs`：`Intl.Segmenter('zh', { granularity: 'word' })` → 过滤 `isWordLike` → 小写。worker 用 `parentPort.postMessage` 回传，避免 worker stdout 干扰 JSON。

## 一致性输出（原始）

```
[OK] 宿主 Node 主进程            node=22.22.2 electron=- icu=78.2 segmenter=function locales=zh,zh-CN,en
[OK] 宿主 Node worker         node=22.22.2 electron=- icu=78.2 segmenter=function locales=zh,zh-CN,en
[OK] Electron 44 主进程        node=24.22.2 electron=44.11.3 icu=78.2 segmenter=function locales=zh,zh-CN,en
[OK] Electron 44 worker      node=24.22.2 electron=44.11.3 icu=78.2 segmenter=function locales=zh,zh-CN,en

=== 分词一致性（与宿主 Node 主进程逐样例对比）===
宿主 Node worker         完全一致
Electron 44 主进程        完全一致
Electron 44 worker     完全一致
```

`resolvedOptions: {"locale":"zh","granularity":"word"}`；`Intl.Segmenter.supportedLocalesOf(['zh','zh-CN','en']) = zh,zh-CN,en`。四个运行时 12 个样例逐样例完全一致，说明 Electron 44 带完整 ICU 中文词典（**没有**退化成按字切分）。

## 12 个样例的原始分词

```
研究生命的起源                              → 研究 | 生命 | 的 | 起源
南京市长江大桥                              → 南京市 | 长江 | 大 | 桥
用 React 写一个 Tiptap 编辑器，支持 Markdown 往返 → 用 | react | 写 | 一个 | tiptap | 编辑 | 器 | 支持 | markdown | 往返
智慧芽专利检索系统支持 BM25 与 FTS5          → 智慧 | 芽 | 专利 | 检索 | 系统 | 支持 | bm25 | 与 | fts5
人工智能与机器学习在药物研发中的应用          → 人工 | 智能 | 与 | 机器 | 学习 | 在 | 药物 | 研发 | 中的 | 应用
他说的确实在理                              → 他 | 说的 | 确实 | 在 | 理
2026年11月14日，Electron 44 发布            → 2026 | 年 | 11 | 月 | 14 | 日 | electron | 44 | 发布
结合 MySQL FTS5 与 BM25 做中文全文检索       → 结合 | mysql | fts5 | 与 | bm25 | 做 | 中文 | 全文 | 检索
南京市长江大桥和研究生命科学                  → 南京市 | 长江 | 大 | 桥 | 和 | 研究 | 生命 | 科学
知周AI笔记的双向链接与反向链接面板            → 知 | 周 | ai | 笔记 | 的 | 双向 | 链 | 接 | 与 | 反向 | 链 | 接 | 面板
专利族与简单同族、FTO 自由实施分析            → 专利 | 族 | 与 | 简单 | 同族 | fto | 自由 | 实施 | 分析
我今天不想去上班，因为下雨了                  → 我 | 今天 | 不想 | 去 | 上班 | 因为 | 下雨 | 了
```

## jieba-wasm 对照（独立临时目录 `/tmp/zz-spike-1`，未改仓库 lockfile）

```bash
cd /tmp/zz-spike-1 && env -u NODE_OPTIONS npm install jieba-wasm --no-audit --no-fund
# added 1 package in 21s
```

实测 `node_modules/jieba-wasm/package.json`：`version=2.4.0`、`license=MIT`、`main=./pkg/nodejs/jieba_rs_wasm.js`，exports 分 node/deno/browser/import/require 五种条件。`du -sh` = **17M**（含 4 份各约 4,015,308 字节的 `.wasm`，运行时只用 1 份约 4MB）。`npm view jieba-wasm time.modified --json` = `2025-09-17T08:54:48.619Z`（约 14 个月前，仍在规则 16 的一年维护窗口外，需注意）。

导出：`cut`、`cut_all`、`cut_for_search`、`tokenize`、`tag`、`add_word`、`with_dict`。

```
南京市长江大桥
  jieba : 南京市 | 长江大桥
  Intl  : 南京市 | 长江 | 大 | 桥
知周AI笔记的双向链接与反向链接面板
  jieba : 知 | 周 | ai | 笔记 | 的 | 双向 | 链接 | 与 | 反向 | 链接 | 面板
  Intl  : 知 | 周 | ai | 笔记 | 的 | 双向 | 链 | 接 | 与 | 反向 | 链 | 接 | 面板
结合 MySQL FTS5 与 BM25 做中文全文检索
  jieba : 结合 |   | mysql |   | fts5 |   | 与 |   | bm25 |   | 做 | 中文 | 全文检索
  Intl  : 结合 | mysql | fts5 | 与 | bm25 | 做 | 中文 | 全文 | 检索
人工智能与机器学习在药物研发中的应用
  jieba : 人工智能 | 与 | 机器 | 学习 | 在 | 药物 | 研发 | 中 | 的 | 应用
  Intl  : 人工 | 智能 | 与 | 机器 | 学习 | 在 | 药物 | 研发 | 中的 | 应用
```

注意 `jieba.cut()` 会把空格和标点作为独立 token 返回（上例的空白项、`、`），使用前必须过滤；`Intl.Segmenter` 用 `isWordLike` 已自动过滤。

worker_threads 加载实测（`/tmp/zz-spike-1/worker.cjs`，CJS 入口）：

```
worker_threads 加载 jieba-wasm OK: {"cut":["南京市","长江大桥"],"keys":17}
```

首次尝试用 `new Worker(code, { eval: true })` 失败并报 `require is not defined in ES module scope`，是探针脚本本身被当成 ESM 的问题，不是包的问题；改成 `.cjs` 文件入口后成功。

## 未验证

- 未测 1 万篇笔记规模下两种分词对 Recall@5 / p95 的影响（属 RET-01、RET-03）。
- 未测 `jieba-wasm` 在 asar 打包后的 WASM 加载路径（若将来引入，需在 M0-03 的 `files` 白名单里放行 `.wasm`）。
