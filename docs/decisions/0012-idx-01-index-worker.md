# 0012 IDX-01 索引 worker：运行时指纹重建、`contentless_delete=1`、切块与增量策略

- 状态：已接受
- 日期：2026-11-14
- 关联：IDX-01，手册 `03-storage.md`、`08-retrieval-sag2.md`、`12-roadmap.md`，AGENTS.md 规则 3/9/13/15，ADR 0005（SPK-1）、0008（SPK-4）、0011（CORE-01）

## 背景

IDX-01 要交付 worker RPC、schema 与版本号、统一 `segment()`、Markdown 切块、`term_df` 维护、增量索引与首次建索引进度，验收是「1 万篇 60 秒建完」「修改一篇 1 秒内可搜」「删掉 `index.sqlite` 自动重建」。手册 03 的 schema 写于 M0 之前，SPK-1/SPK-4 已证明其中三处需要改：中文分词必须过滤停用词并绑定版本、纯 `content=''` 表不能删除、`snippet()`/`highlight()` 在 contentless 表上静默返回 `null`。手册没写清楚的部分：版本号是否只比 `user_version`、切块如何保证 `heading_path` 正确、增量比对用什么凭据、非 Markdown 文件怎么索引、worker 与主进程怎么接线。

约束：`packages/index` 必须纯 Node（MCP 进程、评测脚本复用），索引库只在 worker 线程打开，`renderer` 拿不到 Node，日志与错误不能带路径或正文。

## 决定

1. **`chunks_fts` 改为 `contentless_delete=1`，用「删旧行 + 插新行」代替 UPDATE**。实测纯 `content=''` 表 `DELETE`/`UPDATE` 直接报错；`contentless_delete=1` 表 `DELETE FROM chunks_fts WHERE rowid = ?` 可正常移除索引项，但 `UPDATE` 只改部分列仍报 `cannot UPDATE a subset of columns`，整行全列 UPDATE 才允许。`IndexStore.replaceFile()` 因此先删旧 FTS 行，再插入新行，不写 UPDATE。`files_trgm` 保持普通 trigram 表，`rowid` 与 `files.id` 对齐。
2. **片段与高亮不依赖 FTS5 函数**：`IndexStore.search()` 直接返回 `chunks.text`，RET-01 从原文生成片段并用文本节点/Decoration 高亮。SPK-4 已实测 `snippet()`/`highlight()` 在 contentless 表上返回 `null`。
3. **索引库版本 = `PRAGMA user_version`（当前 1） + `meta.fingerprint` 运行时指纹**。指纹为 `schema | segment(SEGMENT_VERSION) | icu | unicode | sqlite | runtime(node/electron)` 六项拼接。任一不一致、库损坏、或库文件被删（含残留 `-wal`/`-shm`），`openIndexDatabase()` 只删 `index.sqlite*` 三个文件并重建，绝不碰用户笔记。宿主 Node 22（SQLite 3.51.2）与 Electron 内置 Node 24（3.53.4）视为不同运行时，跨运行时复用索引会重建 —— 索引是派生数据，宁可重建（ADR 0008 决定 6）。`journal_mode=WAL`、`synchronous=NORMAL`、`foreign_keys=ON`、`busy_timeout=5000`。
4. **`segment()` 是全项目唯一分词入口**（`packages/index/src/segment.ts`），`SEGMENT_VERSION = 1` 写进指纹：过滤 `!isWordLike` → 小写 → 极简英文词干 → 中英停用词 → 无字母数字碎片。`stopwords` 以 **TS 常量**发布而不是手册 08 写的 `stopwords/*.txt`：`index` 会被 esbuild 打成 CJS worker 并放进 asar，运行时没有稳定可解析的资源目录，改成 TS 常量可避免「打包后读不到词表」。用 esbuild 现场打包 `segment.ts` 进 `worker_threads`，复用 SPK-1 的 12 个中文样例做逐样例一致性测试。
5. **切块按标题层级，标题切换强制收口**：每块存 `heading_path`、`start_line/end_line`、`has_code`；超长段落按句子边界切，相邻块重叠 1 句（重叠会让块略超 `maxChars`，这是保证上下文连续的可接受代价；无句末标点的硬切片段不重叠）。标题切换即使当前块未满 `minChars` 也要收口，否则短章节会并进上一章节的块、`heading_path` 变错。代码块保留原文并标记 `has_code`，deep 扩展词不从代码里取（手册 08）。**这是「转纯文本供检索」，不是 ED-01 的 Markdown 往返保真**，不写任何用户文件。
6. **增量比对：`mtime + size` 快路径跳过 → 内容 SHA-256 → 只有 hash 变了才重建块**。mtime 变但 hash 相同只 `touchFile()` 更新 mtime/size。一个文件一个事务；删除旧块时同步删除 `chunks_fts` 行并把 `term_df` 的 df 减 1、归零行清掉（`term_df` 只统计过滤停用词后的词）。全量扫描忽略点目录、`.git`、`node_modules` 与符号链接，所有读取都过 `core.resolveInVault()`。非文本类文件只登记 `files` 行与 `files_trgm`（PDF/docx/xlsx 抽文字属 PV-03）。首次建索引逐批投递 `scan/cleanup/index/done` 进度，支持 `pause/resume` 与 `AbortSignal`。
7. **worker RPC 用「消息 ID + 请求/响应」**，逐方法校验入参，串行执行避免 `reindex` 与 `applyChanges` 并发写同一 SQLite 连接；进度与错误走事件通道，错误收敛成 `{code, message}` 且不含路径/正文。主进程 `main/index-service.ts` 一个笔记库一个 worker，订阅 `watchVault()`（ADR 0011 的遗留接线），笔记库 open/create/use/close 后重启，退出前终止。**本卡不新增 renderer 的 `index.*` IPC**：进度条、搜索面板、设置项由 UI-01 / RET-01 接线，`registerIpc` 的「每个登记通道都有处理器」约束因此不受影响。
8. **覆盖率与性能验收接入工程门槛**：`pnpm test` 的 80% 阈值从 `packages/core/src` 扩到 `packages/index/src`（手册 02）。1 万篇性能用例默认跑 200 篇冒烟，用 `ZZNOTE_INDEX_PERF=1 pnpm test` 显式跑全量，避免每次 CI 多花十几秒；实测数字写在下节。

## 备选方案

| 方案 | 结果 |
|---|---|
| 保留 `content=''`，每次变更重建整张 FTS 表 | 能做但违背「增量索引、1 秒搜到新内容」，成本随笔记数增长 |
| `content='chunks'` 外部内容表 + 触发器 | 可行但要维护触发器与旧值回填；`contentless_delete=1` 实测已满足「按 rowid 删旧行」，更简单 |
| 用 `snippet()` / `highlight()` | contentless 表上静默返回 `null`，功能直接失效（ADR 0008） |
| 只比 `PRAGMA user_version` | 分词输出、ICU/SQLite 版本变化时旧索引与新查询不对齐，且宿主 Node 与 Electron 的 SQLite 小版本不同 |
| `stopwords/*.txt` 运行时读取 | worker 被打成单个 CJS 并进 asar，资源路径不可靠；改 TS 常量，代价是改词表要发版（本来也要重建索引） |
| 标题切换不强制收口（凑够 `minChars` 再切） | 短章节 `heading_path` 错误，测试直接复现，见 `chunk.test.ts` |
| 每次变更重算全库 `term_df` | O(N) 且阻塞增量；改为按块的唯一词集合做 ±1 维护 |
| 直接给 renderer 加 `index.*` IPC 显示进度 | 越出本卡范围且 `registerIpc` 要求所有登记通道都有处理器；进度事件已交付，界面接线归 UI-01/RET-01 |

## 证据

**三条验收（本机 macOS arm64，宿主 Node 22.22.2 / SQLite 3.51.2，2026-11-14）**：

| 验收 | 命令 | 结果 |
|---|---|---|
| 1 万篇 60 秒内建完 | `ZZNOTE_INDEX_PERF=1 pnpm exec vitest run packages/index/tests/performance.test.ts` | **9,908 ms / 10,000 篇**，远低于 60s；`progress.indexed = 10000` |
| 修改一篇 1 秒内可搜 | 同上 | **7 ms**（写文件 → `updateFile` → `search('量子纠缠')` 命中） |
| 删掉 `index.sqlite` 自动重建 | `kernel.test.ts` + Electron E2E | 重新 `ensureOpen()` 检测库缺失 → 清残留 WAL/SHM → 重建 → 全量重索引 → 原内容仍可检索 |

补充：10,000 篇规模下 OR 查询 **6 ms / 20 命中**；200 篇冒烟首次建索引 366–844 ms，单篇增量 3–5 ms。

**Electron 运行时全链路**（`tests/e2e/index-worker.mjs` + `index-worker-harness.cjs`，`pnpm test:e2e` 第四组）：用 `ELECTRON_RUN_AS_NODE=1` 启动 **Electron 44.11.3 / Node 24.22.2 / SQLite 3.53.4**，加载 `build.mjs` 打出的真实 `dist/workers/index-worker.cjs`，跑通 `open → reindex → search → update → search → 删库 → status → search`，并断言 `journal_mode=wal`、旧词不再命中、进度事件到达 `done`。`vault.mjs` 另断言主进程服务自动创建 `<vault>/.zznote/index.sqlite`。

**打包后 asar 冒烟**：`pnpm dist:mac -- --arm64` 产出未签名安装包，`app.asar` 内含 `/dist/workers/index-worker.cjs`（996 个条目 / 922 个文件通过 `afterPack` 逐文件核验）。直接启动打包后的可执行文件（独立临时 userData 与笔记库），日志出现 `[index] done 1/1 indexed=1`，临时库里生成 `.zznote/index.sqlite` —— 说明 worker 从 asar 加载与 `node:sqlite` 在打包应用内都可用。此前 ADR 0008 列的「打包后 asar 内 `node:sqlite` 未验证」在本卡关闭。

**contentless_delete=1 实测**（本机 `node:sqlite`）：`DELETE FROM f WHERE rowid=1` 后 `MATCH 'alpha'` 返回 `[]`；`UPDATE f SET c=...`（部分列）抛 `cannot UPDATE a subset of columns`；全列 `UPDATE` 成功。`snippet()`/`highlight()` 的 null 结论沿用 SPK-4 证据。

**全量验证**：`pnpm check` 六步（类型检查两个 project、ESLint、Prettier、依赖方向 107 modules / 314 deps、98 文件行数、密钥扫描）、`pnpm test` **33 文件 / 185 测试**，覆盖率 All files **95.10 / 86.33 / 96.05 / 98.22%**，其中 `index/src` **97.43 / 88.17 / 98.71 / 99.03%**（四项均 ≥80%）、`pnpm test:e2e` 3 + 5 + 1 组全绿。

## 影响

- **手册 03 已按实现更新**：索引用「版本与重建」「索引库实现约定」两节，schema 改成 `contentless_delete=1`，补 `has_code`、`term_df`、WAL、分词版本绑定、增量快路径、非文本范围、错误码；删掉 SPK-1 的「需验证」标注。
- **手册 08 已按实现更新**：词库路径改为 `src/stopwords.ts` 并说明原因；片段高亮改成从 `chunks.text` 生成；trigram 补「≥3 字符、两字中文走 LIKE 降级」；切块补充标题收口与重叠取舍。
- **登记项**：`packages/shared/src/errors.ts` 新增 `ZZ_INDEX_UNAVAILABLE`、`ZZ_INDEX_FAILED`；worker RPC 的 10 个方法登记在 `apps/desktop/src/workers/index-rpc.ts`；`apps/desktop/package.json` 加 `@zznote/index` workspace 依赖；`apps/desktop/scripts/build.mjs` 增加 worker 入口；`eslint.config.mjs` 允许 E2E harness 用 CJS `require`。**没有新增任何第三方 npm 依赖**（`node:sqlite` 是内置模块）。
- **对后续卡**：RET-01 在 `IndexStore.search()` 之上做文件聚合、加分项、`files_trgm` 子串/中文两字 LIKE 降级、片段与高亮，并登记 `index.*` IPC；UI-01 接进度条与设置页；UI-02 让文件树变更触发 `applyChanges`；CORE-02 用 `links` 表做重命名引用更新；ED-05 用 `tags`/`links` 做反链与属性面板；PV-03 的 `extractText` 补非文本文件的 chunks；AI-06 建 `ai_jobs` 表；MCP-01 复用本包时用自己的 worker 或只读连接。

## 遗留与风险

- **进度条、搜索面板、索引设置项尚未有界面**：事件流与 RPC 已就绪，界面属 UI-01 / RET-01；本卡没有新增 renderer IPC。
- `files_trgm` 已建表但本卡只写不查；RET-01 要补 trigram 子串与「两字中文 → LIKE」降级路径。
- PDF/docx/xlsx/pptx 的正文抽取未实现（PV-03），当前只索引文件名；图片 OCR 仍在后续版本。
- 打包后的 asar 内加载已在本卡冒烟通过（见上）；**Windows / 签名公证后**的 worker 启动仍未验证，MCP-01 / REL-01 复测。
- `Intl.Segmenter` 词典随 ICU 升级会变化，靠指纹重建；`SEGMENT_VERSION` 与词表变更必须同步升级或触发重建。
- 10k 性能用例默认跑 200 篇，CI 不会自动覆盖 1 万篇（避免 CI 时长与偶发抖动）；需要全量数据时显式跑 `ZZNOTE_INDEX_PERF=1 pnpm test`。
- `node:sqlite` 在 Node 24 仍是实验性 API，Electron 大版本升级时要重跑本卡 E2E。
