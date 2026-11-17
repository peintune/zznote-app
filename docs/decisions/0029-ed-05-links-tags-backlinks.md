# 0029 ED-05 双链、标签、反链、属性

- 日期：2026-11-15
- 状态：已接受
- 相关：ED-05、手册 04「双链与知识组织」、ADR 0012（IDX-01）、ADR 0017（RET-01）

## 背景

手册 04 要把「知识组织」做起来：`[[` 联想、悬停预览、反链面板（分「已链接」与「提到了但没链接」）、标签面板、属性表单编辑。ED-01 只做了 Markdown 保真，INDEX 只做了检索，两者之间缺一层**知识图谱**：`links` 与 `tags` 表在 IDX-01 就已建好并写入，但没有任何查询入口。

本卡把这条链路打通，并在实现中撞到两个**架构级**问题（见决策 2、3），都不是「写错了代码」，而是「切块与反链的目标冲突」。

## 决策

### 1. 反链 = 两块数据，来源不同

| 组 | 来源 | 为什么不能换 |
|---|---|---|
| 已链接 | `links` 表（`wiki` / `embed` / `md` 三种 kind） | 结构化、精确、便宜 |
| 提而未链 | `chunks` 表 `LIKE` **粗筛** + **回原文**精确判定 | `links` 表里只有「写成链接的」，纯文本提及根本没记录 |

界面按手册 04 分成两组展示；「提而未链」的条目带行号与原文片段，点击跳到命中行——因为这种情况下用户没有链接可点，跳到位置是他唯一能做的动作。

### 2. `chunks` 只能当粗筛，精确判定必须回原文

第一版实现是「`chunks.text LIKE '%短语%'` 直接出结果」。E2E 立刻打脸：

```
c.md 里写的是          代码块里的 产品需求
chunks.text 里是       产品需求           ← 围栏被剥掉了
结果                    被算作「纯文本提及」
```

原因在 `chunkMarkdown`：它为**检索**服务，会把 `[[链接]]` 剥成纯文本、把围栏标记删掉、把行内代码的反引号去掉（这样 API 名、术语才能被搜到）。也就是说 **`chunks.text` 已经丢失了「这里原来是不是链接 / 是不是代码」这个信息**。

同一个原因导致更早的一个 bug：a.md 写了 `[[产品需求]]`，切块后变成 `产品需求`，于是它被算作「纯文本提及」，**同时**又因为 `links` 表有记录被算作「已链接」——两条都出，用户会看到一篇笔记在两个组里各出现一次。

修法是把 `chunks` 降级为**粗筛**（回答「哪些文件提到过这个词」），精确判定（区分链接/纯文本、跳过代码块、算行号）回到磁盘原文，用 `mentions.ts` 的 `maskCode` + `linkSpans` 做。

代价是候选文件要多读一遍。但粗筛已把范围压到「提到过这个词的几篇」，读几篇原文是毫秒级，而不是全库扫描。

### 3. 代码屏蔽的规则来自 CORE-01，但**重新实现了一份**

`mentions.ts` 里的 `maskCode` 与 `core/links.ts` 里的 `maskCode` 逻辑相同。没有复用，原因是：

- `core` 的那份是私有函数（`maskCode` 未导出），它服务的是 `parseLinks`；导出它会把「链接解析的内部实现」变成公开 API；
- `index` 依赖 `core` 是允许的（方向正确），但如果把它导出，将来改链接解析就会意外改变反链行为。两份实现对「什么算代码」的判断必须一致，这一点由测试守护（两边都有围栏 / 行内代码 / 未闭合围栏三个用例）。

这是一个**有意的重复**，记录在此以免后人「顺手合并」。

### 4. 短语（标题 + 别名）由 renderer 给，不由索引猜

反链要匹配「谁提到了我」，而「我」在笔记里可能以三种形式出现：文件名、`title` 字段、`aliases`。索引侧只存了 `title`（来自 frontmatter，可能为空），不知道「文件名也算一种称呼」。

所以 `index.backlinks` 的入参带 `phrases: string[]`，由 renderer 先读笔记、拼出 `[文件名, title, ...aliases]` 再传。好处是**匹配规则只在一处**（`mentions.ts`），索引不需要理解「标题」这个语义；坏处是每次查反链要多读一次当前笔记（几次毫秒级 IPC，可接受）。

`phrases` 做了两层约束：IPC schema 限 20 条 × 200 字，worker RPC 再滤一次。理由是不能让一个超长字符串进 `LIKE '%...%'` 做全表扫。

### 5. 标签面板走索引，不扫文件

`tags` 表在 IDX-01 就已随文件索引写入（`parseTags` 抽正文 `#标签` + frontmatter `tags`）。本卡只加三个只读查询：`allTags`（全库聚合 + 计数）、`filesByTag`、`tagsOf`。1 万篇笔记的标签面板因此是瞬开的——不需要遍历目录。

### 6. `[[` 联想：候选一次拉全库，之后纯本地过滤

手册 04 要求联想 < 100ms。这条路径上唯一可能慢的是 IPC 往返，所以：

- **候选只拉一次**（`index.listPaths({ limit: 2000 })`），缓存在 composable 里；
- 之后每次击键只用 `suggest()` 纯函数在本地过滤 + 打分（完全相同 1000 / 前缀 800 / 词首 600 / 子串 400 / 模糊 200）；
- 候选缓存在切换笔记库时清空（`reset()`），否则会联想出已经不存在的笔记。

`suggest()` 与 `parseWikiQuery()` 都放在 `@zznote/editor` 而不是 `@zznote/index`：renderer 的允许依赖是 `shared / editor / preview`，放 index 里会被 dependency-cruiser 拦下（实际拦了，见下）。

### 7. 属性面板：整篇写入，不单独改 frontmatter

`PropsEditor` 保存时走 `vault.writeFile`（带 `expected` 版本），而不是「只改 frontmatter 那一块再写回」：

- `NoteEditor` 已有完整的保存链路与冲突检测，另造一条会绕过它；
- 带 `expected` 意味着外部修改仍会被检出（`ZZ_EXTERNAL_CONFLICT`），不会静默覆盖；
- YAML 拼接限制在**单行标量**：`replaceYamlField` 只处理 `key: value` 与逗号分隔数组。嵌套对象/多行块标量交给源码模式，属性面板不假装懂它们。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 反链只用 `links` 表 | 手册 04 明确要求「提到了但没链接」那一组 |
| 反链直接扫全库原文（不用 `chunks` 粗筛） | 1 万篇要读 1 万个文件，秒级；粗筛把范围压到个位数 |
| 用 FTS5 而不是 `LIKE` 做粗筛 | 标题常是 2–3 字短词，FTS5 分词召回在这种长度上不可靠（手册 08 已记两字中文要降级 `LIKE`） |
| 在 `chunks` 表里加一列「原文片段」供反链用 | 等于为反链再存一份正文，存储翻倍；而且两份正文会不同步 |
| `[[` 联想每次输入都问索引 | 手册 04 的 100ms 目标会被 IPC 往返吃掉 |
| 属性面板只读（原 UI-01 的行为） | 手册 04 要求「属性用表单编辑」 |
| 把 `suggest` 放 `@zznote/index` | renderer 依赖白名单不允许；实际被 dependency-cruiser 拦下，改放 `editor` |

## 证据

- 单测：
  - `packages/index/tests/mentions.test.ts`（21 条）：目标归一化、代码屏蔽、链接位置、提及抽取（链接 vs 纯文本、自己不算、单字过滤、长短语优先、行号、条数上限、代码不算、去重排序）。
  - `packages/index/tests/backlinks.test.ts`（9 条）：三种 `[[...]]` 写法指向同一篇、指向别人的不算、同名不同目录、`LIKE` 通配符转义、标签聚合与替换。
  - `packages/index/tests/backlink-flow.test.ts`（8 条）：**把 E2E 抓到的两个 bug 固化成用例**——已链接不重复算作提而未链、代码块里的不算、自己不算、读不到原文时跳过、`createBodyReader` 去 frontmatter / 越界返回 null。
  - `packages/editor/tests/suggest.test.ts`（19 条）：五档打分、命中区间、`allowCreate`、稳定排序、`parseWikiQuery` 的「取最近一个未闭合 `[[`」、`splitWikiLink`。
  - `apps/desktop/tests/props-yaml.test.ts`（16 条）：替换/追加/删除字段、删掉缩进续行、清掉旧多行结构、逗号数组、正则字符字段名、前缀不误伤、CRLF、布尔字符串、frontmatter 切分（含 `...` 结束符与 BOM）。
- E2E `apps/desktop/tests/e2e/links.mjs`：真实 Electron + 真实索引 worker，4 篇 seed 笔记 → `index.backlinks` 返回 `linked=[a.md]`、`mentioned=[b.md]`（`c.md` 的代码块被排除）→ 标签聚合出 `读书`/`项目/甲` 且 `filesByTag` 命中 → 属性写入后磁盘上的 `title` 真的变了并被重新解析。已加入 `pnpm test:e2e`。
- 全仓：`vitest run` 62 文件 820 测试通过（`tests/package-security.test.mjs` 5 条因当前沙箱不能写 asar 而失败，改动前同样失败）；`node scripts/check.mjs` 六步全过。

**E2E 抓到的两个真实 bug**（单测抓不到，因为单测里我「以为」`chunks.text` 就是原文）：

1. 写在 `[[产品需求]]` 里的名字被算成「纯文本提及」→ 一篇笔记同时出现在「已链接」和「提而未链」两组。
2. 代码块里的名字被算作提及 → 用户看到一堆「提到了但没链接」，点过去发现是代码示例。

两者的根因是同一个：切块为检索服务做了降噪。修法不是「让切块别降噪」（那会破坏检索质量），而是**把精确判定搬到原文上**。

## 影响

- 手册 04「双链与知识组织」需要补：反链的两块数据来源、`chunks` 只作粗筛的理由、`[[` 联想的性能策略（一次拉全库 + 本地过滤）、属性面板只编辑单行标量。
- 新增 4 个 IPC 通道（`index.backlinks` / `index.allTags` / `index.filesByTag` / `index.tagsOf`）与 4 个 worker RPC 方法，契约见 `packages/shared/src/ipc.ts`。
- `packages/index` 的模块拆分：`mentions.ts`（纯判断）、`graph.ts`（只读 SQL）、`backlinks.ts`（编排）、`rows.ts`（`node:sqlite` 收窄）、`store.ts` 只留写入与检索。`suggest.ts` 移到 `@zznote/editor`。
- 遗留：悬停预览（手册 04 要求）未做，需要 `zznote-file://` + 防抖取文；关系图谱显式留给 v3.1；`mentions.ts` 与 `core/links.ts` 的 `maskCode` 是重复实现；反链粗筛上限 200 块，超大库可能截断；属性面板不编辑嵌套结构。
