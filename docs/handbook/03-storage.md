# 03 存储：笔记库、Markdown 格式、索引

## 笔记库（Vault）

- 笔记库就是用户选的一个文件夹。可以同时打开多个，左侧栏切换。
- 笔记库里的**所有文件都是用户数据**，我们只读写用户明确操作的文件，以及 `.zznote/` 目录。
- 文件夹就是分类，不另外维护一套虚拟目录树。

```
我的笔记库/
├─ .zznote/
│  ├─ config.json        笔记库级设置：附件目录、模板目录、每日笔记格式、MCP 范围等
│  ├─ index.sqlite       索引库（可以随时删除重建，不是数据源）
│  ├─ history/           历史版本快照（按笔记 id 分目录，gzip）
│  ├─ trash/             保留位置；默认用系统回收站
│  └─ legacy-backup/     旧版 .tnote 迁移前的原文件
├─ 收集箱/               默认的快速记录位置（可配置）
├─ attachments/          默认附件目录（可配置：全局、或"当前笔记同级/assets"）
├─ templates/
└─ 任意用户目录/…
```

## 笔记文件格式

- 后缀 `.md`，UTF-8 编码，LF 换行（保存时保留文件原来的换行风格）。
- 方言：**CommonMark + GFM**（表格、任务列表、删除线、自动链接），外加以下扩展，全部与 Obsidian 兼容：

| 扩展 | 语法 |
|---|---|
| frontmatter | 文件开头 `---` 包起来的 YAML |
| 双链 | `[[笔记名]]`、`[[笔记名#标题]]`、`[[笔记名\|显示文字]]` |
| 嵌入 | `![[图片.png]]`、`![[笔记名]]`、`![[图片.png\|300]]`（宽度） |
| 标签 | 正文里的 `#标签`、`#父/子`；frontmatter 里的 `tags: [a, b]`。**只对 Markdown 笔记抽取**，代码与网页里的 `#include`、CSS id 不算（IDX-03，ADR 0065）；`](#锚点)` 与纯符号 `#/` 也不算 |
| 提示块 | `> [!note] 标题`，类型包括 note/tip/warning/danger/info/quote，可折叠 `> [!tip]-`（`-` 默认收起、`+` 默认展开；带 `-`/`+` 的在编辑器里是折叠块，ED-07） |
| 数学公式 | `$行内$`、`$$块级$$`（KaTeX） |
| 图表 | 语言标记为 ```` ```mermaid ```` 的代码块 |
| 脚注 | `[^1]` |
| 高亮 | `==文字==` |
| 图片尺寸 | `![alt](path "title")`，宽度写成 `![alt\|300](path)`（Obsidian 写法） |

- **约定的 frontmatter 字段**（都是可选的，不认识的字段原样保留）：

```yaml
---
id: 01JD7...            # ULID，首次被索引时生成；用于历史版本、链接重命名追踪
title: 可选，不写就用文件名
tags: [ai, 读书]
aliases: [别名]
created: 2026-11-14T10:00:00+08:00
updated: 2026-11-14T10:00:00+08:00
source: https://...      # 导入或剪藏的来源
summary: AI 生成的摘要（AI 整理功能写入，用户可以修改）
---
```

- **写入原则**：只有用户编辑过，或者用户触发了 AI 整理，才写 frontmatter。**不要给每个文件自动加 id**，以免污染用户的 Git 历史。没有 id 的笔记在索引库里用路径追踪；需要 id 时（例如创建历史版本）再写入。

## 文件操作（packages/core）

- **笔记库注册表**：`VaultRegistry` 管理「打开 / 新建 / 切换 / 关闭」多个笔记库，状态由宿主原子写入 `userData/vaults.json`（不写笔记库）。新建只创建目录和 `.zznote/`；`.zznote/config.json` 由设置页（UI-01）按需创建。`zznote-file://vault/` 的根目录取当前激活笔记库。
- `resolveInVault(vaultRoot, relPath)`：先规范化路径（拒绝绝对路径、`..` 段、反斜杠、NUL）并做词法前缀检查，再 realpath 做物理前缀检查，拒绝 `..` 和符号链接逃逸。**所有**文件 API 都必须经过它。目标文件不存在时，逐级向上 realpath 存在的祖先目录再拼回剩余段，避免「链接目录/新文件.md」绕过守卫。
- **原子写入**：同目录写 `<文件名>.zznote-tmp-<随机hex>`（`wx` 独占）→ fsync 文件 → rename → fsync 目录；失败清理临时文件，崩溃残留由 `cleanupTempFiles()` 按命名模式清理。写之前用内容的 SHA-256 判断外部修改（mtime 只作辅助证据）：被改过就返回 `ZZ_EXTERNAL_CONFLICT`，界面给"重新加载 / 覆盖 / 另存为"，**绝不静默覆盖**；只有用户明确选覆盖才传 `force`。保存时保留原文件的 LF / CRLF 风格。
- **冲突协议**：`read()` 返回 `FileVersion { hash, mtimeMs, size }`，`write()` 必须带 `expected`（`null` 表示新建、对象表示基于读到的版本）；文件被外部删除返回 `ZZ_FILE_NOT_FOUND`，已有同名文件返回 `ZZ_ALREADY_EXISTS`。
- **frontmatter 原文保留**：只替换约定字段的值区域（按 YAML Pair 的位置切片，值写成单行 JSON 形式），未识别字段、注释、块结构、分隔符和正文逐字节不变；只有原本没有 frontmatter 时才新建，YAML 不是映射时拒绝改写。不自动写 `id`。
- **双链与标签**：`parseLinks()` / `parseTags()` 先把围栏代码块和行内代码替换成等长空白再匹配，代码块里的字面量不算链接；frontmatter 的 `tags` 与正文标签合并返回。识别 `[[笔记]]`、`[[笔记#标题]]`、`[[笔记|显示]]`、`![[图片.png|300]]` 与 `#父/子` 标签。
- **重命名或移动笔记**：在设置里可以选择"自动更新引用"（默认开启）。开启后扫描所有指向它的 `[[链接]]` 和相对路径链接并一起改写，改写前给出变更列表让用户确认，可以撤销（CORE-02）。
- **删除**：走系统回收站；同时清理索引里对应的数据（IDX-01）。实现通过 `TrashFn` 注入：桌面端是 Electron 的 `shell.trashItem`，纯 Node 进程与自动化测试用 `.zznote/trash/` 兜底；未注入时抛 `ZZ_TRASH_UNAVAILABLE`，绝不退化成永久删除。
- **文件监听**：`watchVault()` 基于 chokidar 6（要求 Node ≥22.22），忽略 `.zznote`、`.git`、`node_modules` 与所有点开头目录，变化防抖 500ms 后投递相对路径（`/` 分隔）。

错误码登记在 `packages/shared/src/errors.ts`：`ZZ_VAULT_NOT_FOUND`、`ZZ_PATH_OUTSIDE_VAULT`、`ZZ_FILE_NOT_FOUND`、`ZZ_ALREADY_EXISTS`、`ZZ_EXTERNAL_CONFLICT`、`ZZ_TRASH_UNAVAILABLE`，以及索引侧的 `ZZ_INDEX_UNAVAILABLE`、`ZZ_INDEX_FAILED`。IPC 通道登记在 `packages/shared/src/ipc.ts` 的 `vault.*`；worker RPC 方法登记在 `apps/desktop/src/workers/index-rpc.ts`。

## 索引库 schema（packages/index）

每个笔记库一个索引库 `<笔记库>/.zznote/index.sqlite`，由 `node:sqlite` 在**索引 worker 线程**里独占打开：`journal_mode=WAL`、`synchronous=NORMAL`、`foreign_keys=ON`、`busy_timeout=5000`。索引是派生数据，可以随时删掉重建。

**版本与重建**：`PRAGMA user_version` 存 schema 版本（当前 1），`meta.fingerprint` 存运行时指纹 `schema | segment(SEGMENT_VERSION) | icu | unicode | sqlite | runtime(node/electron)`。任一不一致、库损坏、或 `index.sqlite` 被删（含残留 `-wal`/`-shm`），都**只删这三个索引文件并重建**，绝不碰用户笔记。宿主 Node 22（SQLite 3.51.2）与 Electron 44 内置 Node 24（3.53.4）小版本不同，跨运行时复用索引会触发重建（ADR 0008、0012）。

```sql
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  path TEXT UNIQUE NOT NULL,        -- 相对笔记库根目录的路径，使用 / 分隔
  note_id TEXT,                     -- frontmatter.id，没有就是 NULL
  kind TEXT NOT NULL,               -- md|html|pdf|docx|xlsx|pptx|image|audio|video|code|text|other
  title TEXT, mtime INTEGER, size INTEGER, hash TEXT,
  frontmatter TEXT,                 -- JSON 格式
  summary TEXT,
  indexed_at INTEGER
);
CREATE TABLE chunks (               -- 检索单位，见 08
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  heading_path TEXT,                -- 例如 "第一章 > 1.2 小节"
  text TEXT NOT NULL,               -- 原文（Markdown 转成纯文本）；片段与高亮的唯一来源
  seg TEXT NOT NULL,                -- 分好词、用空格连接的文本，供 FTS 使用
  start_line INTEGER, end_line INTEGER, char_len INTEGER,
  has_code INTEGER NOT NULL DEFAULT 0  -- 块里含代码块，deep 扩展词不从代码取
);
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  title_seg, heading_seg, seg,      -- 三列分别加权，见 08
  content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE files_trgm USING fts5(path, title, tokenize='trigram');  -- 文件名模糊搜索
CREATE TABLE links (src_file INTEGER, target TEXT, target_file INTEGER, kind TEXT); -- wiki|md|embed
CREATE TABLE tags (file_id INTEGER, tag TEXT);
CREATE TABLE term_df (term TEXT PRIMARY KEY, df INTEGER);   -- SAG2 扩展用的文档频率
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- ai_jobs（AI 整理任务队列，见 07）由 AI-06 建表，本卡不提前创建
```

- **`contentless_delete=1`**：纯 `content=''` 表不支持 DELETE/UPDATE，增量更新必须能删旧块。实测该选项下按 rowid `DELETE` 可用，但只改部分列的 `UPDATE` 仍报错，因此写操作统一「删旧行 + 插新行」。FTS5 的 `snippet()`/`highlight()` 在 contentless 表上静默返回 `null`，**片段与高亮只能从 `chunks.text` 生成**。
- **中文分词**（SPK-1 / ADR 0005 已验证，IDX-01 落地）：`Intl.Segmenter('zh', {granularity:'word'})`，Electron 44 主进程、worker 与开发机 Node 的 ICU 均为 78.2，四组运行时 12 个样例完全一致。过滤 `!isWordLike`、小写、极简英文词干、中英停用词后用空格连接存进 `seg`。**建索引和查询用同一个 `segment()`**（`packages/index/src/segment.ts`），`SEGMENT_VERSION` 写进运行时指纹，输出格式变了必须重建索引。词表以 `src/stopwords.ts` 的 TS 常量发布（worker 会被打进 asar，运行时没有可靠的资源目录，见 ADR 0012）。不引入 `jieba-wasm`：实测 17MB、最近发布 2025-09-17 超出一年维护窗口，且需额外保证跨进程同词典。
- `term_df` 只统计过滤停用词之后的词，按块的唯一词集合做 ±1 维护、df 归零即删除，避免单字虚词污染 IDF（08 的扩展词公式）。
- 非 Markdown 文件：`.md/.markdown/.html/.htm/.txt/.csv` 与常见代码后缀会切块；docx/xlsx/pptx 由 IDX-02 抽正文，PDF 由 AI-13（`unpdf`，50MB 上限、30s 超时、扫描件不做 OCR，见 ADR 0068）抽正文，均按纯文本切块；图片、音视频只登记 `files` 行与 `files_trgm`，图片 OCR 放到后续版本。
- **增量更新**：主进程订阅 `watchVault()`（500ms 防抖）把相对路径投递给 worker；worker 用 `mtime + size` 快路径跳过，内容 SHA-256 相同只更新 mtime，只有 hash 变了才重建该文件的块、链接、标签与 `term_df`，一个文件一个事务。全量扫描忽略 `.zznote`、`.git`、`node_modules`、点开头目录与符号链接，所有读取都过 `resolveInVault()`。首次建索引投递 `scan/cleanup/index/done` 进度事件，支持暂停与取消；实测 1 万篇 9.9 秒（目标 60 秒），单篇改动 7ms 后可检索。
- **worker RPC**：`apps/desktop/src/workers/` 用「消息 ID + 请求/响应」串行调用（10 个方法，逐方法校验入参），进度与错误走事件通道；主进程 `main/index-service.ts` 一个笔记库一个 worker，笔记库切换时重启、退出前终止。renderer 的 `index.*` IPC、进度条与索引设置项由 UI-01 / RET-01 接线。

## 历史版本（ED-06 已实现，见 ADR 0030）

- 编辑器每次保存时，如果距上次快照超过 10 分钟，或者内容变化超过 20%，就存一份 gzip 快照到 `.zznote/history/<主名-路径短哈希>/<时间戳>.md.gz`。
  - **三个状态字段不能合并**：`snapshotAt`（上次存快照）、`savedAt`（上次保存）、`savedLength`（上次保存的字符数）。只用 `snapshotAt` 会让「首次保存只记基准」之后永远等不到 10 分钟，于是改了很多也不存；时间基准用 `snapshotAt ?? savedAt`，变化量基准用 `savedLength`。
  - **快照存的是「保存前的内容」而不是「即将写入的内容」**：`maybeSnapshot(relPath, { content: previous }, { content: next })`。前者进快照文件，后者只用来算变化量。传错会让用户点历史版本看到一堆和当前一样的副本。
- 每篇笔记最多保留 100 份（免费版 3 份），超出后按时间衰减删除（最近一天全留，一周内每小时留一份，再往前每天留一份），超限时从**最旧**的开始裁。
- **恢复需注册并登录**（UI-09）：未登录仍可查看快照列表和预览；点击恢复引导邮箱注册/登录，登录后须再次手动点击恢复，不自动覆盖。主进程服务层以真实本地账号会话守卫所有 history.restore 调用，未登录返回 ZZ_ACCOUNT_SIGNIN_REQUIRED；登出后不能继续恢复。
- **恢复前先把当前内容存一份快照**：否则「恢复错了」就再也回不去。
- 快照目录用 gzip、文件名是时间戳，**不走原子写**：它是追加型数据，写崩只留一个坏快照，不影响笔记；原子写要多两次 fsync 而这是高频路径。
- 目录名用「主名 + 路径 sha256 前 10 位」而不是 ULID：不自动给笔记写 `id`（硬性规则 10），代价是**重命名后历史会按路径断开**（快照文件本身不会被删）。
- 界面：`Cmd+Shift+H` 打开历史版本，左列时间、右侧预览、可恢复。没有 diff 视图（纯文本 diff 不如原文好读）。

## 旧版 `.tnote` 迁移

- 打开笔记库时如果发现 `.tnote` 文件，提示"发现 N 个旧版笔记，转换为 Markdown"。
- 格式：`.tnote` 是旧版 `editor.getJSON()` 直接 `JSON.stringify` 的结果，即**一份裸的 ProseMirror 文档 JSON**（无版本号、无包装）。
- 转换流程（ADR 0028 已实现）：`packages/importers/src/tnote/` 里的**保守单向渲染器**——认得的节点按语义转 Markdown，不认得的节点递归摊平内容并记警告，**绝不静默丢弃**。
  - 不走手册原定的「用 `packages/editor` 的 schema 生成 headless ProseMirror 文档再序列化」：旧文档里的 `applicationFileComponent`、`draggableItem`、Pro 版 `details`、`AISuggestionInline`、`@docs.plus` 的 hyperlink 在新 schema 里都不存在，会静默丢节点；而 `importers` 也不允许依赖 `editor`（依赖方向）。
  - 节点映射：标题/段落/引用/有序无序任务列表/代码块/分割线/表格/公式/emoji 按常规写法；折叠块转成 Obsidian callout `> [!note]- 标题`（新编辑器不解析 `<details>` HTML）；`underline` 无等价语法，保留文字去掉样式。
- **图片**按 `src` 形态分四种处理：`data:` base64 → 解码落盘（旧版「粘贴图片」的唯一副本）；`file://绝对路径` → 按文件名在源目录里找同名文件；`https://` → 下载，**失败则保留原链接**；相对路径 → 按源目录复制。
  - 附件命名 `笔记名-序号-短哈希.ext`：旧库里大量图片都叫 `image.png`，按原名会互相覆盖。
  - 落盘目录是同级的 `附件/`，Markdown 里写相对路径。
- 原文件**不移动、不删除**。源目录常在笔记库之外，对别人的目录做 `rename` 属于破坏性操作（硬性规则 9）。旧文件留在原位，清理由用户决定。
- 生成一份迁移报告（成功、失败、警告）。**不加**「字数差异 2% 就警告」那一层：转换是结构化的节点映射，不存在 OCR/版式推断那种不确定性，字数差异只会来自「空段落不产出空行」这类刻意的规范化，报警只会制造噪音。
