# 0013 ED-01 编辑器核心：remark 原文切片 + LCS 块对齐，不引入任何 Pro 依赖

- 状态：已接受
- 日期：2026-11-14
- 关联：ED-01，ADR 0006（SPK-2 Markdown 保真）、ADR 0007（SPK-3 Tiptap 扩展）、手册 `04-editor.md`、`13-legacy.md`

## 背景

ED-01 要交付「Tiptap 3 编辑器 + Markdown 往返保真」，硬指标有两条（手册 04）：

1. 「打开 → 不编辑 → 保存」**逐字节不变**；
2. 只编辑某一块时，diff 只包含这一块。

ADR 0006 已经定下技术路线：不用 `@tiptap/markdown`（实测 16 个 fixture 只有 1 个逐字节一致），改用 **remark（mdast）+ 原文偏移切片**。ADR 0006 同时把「编辑状态与 `sourceRange` 的对应」列为**最大风险**，明确要求 ED-01 自行设计并写测试：

> 用户拆分/合并块、跨块选择、撤销重做后，如何判定哪些原文片段失效，PoC 没有覆盖，ED-01 必须设计并写测试。

本卡的核心工作就是把这条风险落地。

## 决定

### 1. 保真机制：原文切片，不是更好的序列化器

解析时记录每个顶层块在原文中的 `[start, end)` 偏移，同时记录块之间的「缝隙」（gap）。

- 未编辑块：`md.slice(start, end)` 原样输出，**绝不交给 serializer**；
- 编辑块：才走 `remark-stringify`；
- 缝隙：原样保留，因此 `A\n\n\n\nB` 的空行数、CRLF、BOM、文档末尾有无换行都不会变。

这解释了为什么「不编辑保存」必然逐字节相等——所有片段都来自原文，序列化器一次都没跑。

### 2. frontmatter 不交给 remark

`remark-frontmatter` 会把 frontmatter 变成 `yaml` 节点，但 Obsidian 的 frontmatter 有各种写法（`---`/`...` 结束、嵌套、中文值）。这里改用正则自行界定 `---` 块，**解析前用等长空白替换**：

- 等长替换保证所有 mdast 偏移仍与原文对齐；
- frontmatter 被当作第 0 个不透明块，`type = 'frontmatter'`，保存时原样切片输出。

代价是映射层要跳过它（`mdastToDoc` 里 `blockCursor` 先 +1），否则 `sourceBlocks` 会整体错位一格——这个 bug 在实现中真实出现过并被测试抓到。

### 3. 块身份追踪：LCS 锚点 + 区间配对（本卡最关键的设计）

最初的实现是「按数组下标逐位比较」。两个致命缺陷，都是测试暴露的：

| 缺陷 | 现象 | 后果 |
|---|---|---|
| 删除中间块后整体错位 | 删掉段落，后续每个节点下标减一，逐下标比较把**后面所有块**都标脏 | 保存时它们全被重新序列化 → 列表 `*` 变 `-`、表格对齐被改写 |
| 基线混用原文与序列化文本 | `- 甲\n- 乙` 的原文与序列化结果不同，拿原文当基线 | 「撤销回原样」后仍被判脏，永远存不回原样 |

最终方案分两层（`alignBlocks`）：

1. 用 **LCS** 找出「内容完全相同」的块作为**锚点**（这些一定没变）；
2. 锚点把序列切成若干段，同段内的旧块与新块**按位置一一配对**（视为改写）；多出的旧块算删除，多出的新块算新增。

为什么不直接用 LCS 结果当对齐结果：LCS 会把「A 被改成 B」拆成「删 A + 增 B」，块身份丢失，撤销回 A 时无法恢复成干净状态。加了区间配对后，「改写」与「增删」被正确区分。

同时每个块保存**两个文本**：

- `sourceRaw`：原文切片，保真输出用；
- `baseline`：初始序列化文本，判断「有没有变」用。

两者分离后，「撤销回原样」= `current === baseline` → 不脏，问题解决。

### 4. 依赖与版本（落实 ADR 0007）

| 类别 | 包 | 版本 | 许可 |
|---|---|---|---|
| remark 管线 | `unified` / `remark-parse` / `remark-gfm` / `remark-stringify` / `remark-frontmatter` | 11.0.5 / 11.0.0 / 4.0.1 / 11.0.0 / 5.0.0 | MIT |
| mdast 工具 | `mdast-util-to-string` / `unist-util-visit` / `@types/mdast` | 4.0.0 / 5.2.0 / 4.0.4 | MIT |
| 编辑器 | `@tiptap/core` / `@tiptap/pm` / `@tiptap/starter-kit` | 3.34.0（整组同版本） | MIT |

**没有引入任何 `@tiptap-pro/*`**。旧仓库泄露 token 的吊销事项仍挂在 STATUS「需要人处理」，不因本卡而关闭。

`remark-frontmatter` / `mdast-util-to-string` / `unist-util-visit` 本卡暂未实际调用（frontmatter 用自写正则、标题文本用自有逻辑），属于为 ED-02/ED-04 预留的最小依赖面——按 `tests/workspace.test.ts` 白名单要求在此登记。

### 5. 文件拆分（遵守 400 行上限）

`mapping.ts` 一度 537 行，触发 `check-file-size`。按转换方向拆开：

| 文件 | 职责 | 行数 |
|---|---|---|
| `mapping-types.ts` | 公共类型（`TiptapNode` 等），避免循环依赖 | ~45 |
| `mapping.ts` | mdast → Tiptap（正向） | ~257 |
| `mapping-reverse.ts` | Tiptap → mdast（反向） | ~258 |
| `mapping-node.ts` | 单节点转换入口（给 session 用） | ~18 |
| `markdown.ts` | 解析、切片、保真序列化 | ~250 |
| `session.ts` | 块对齐 + 编辑会话 | ~310 |

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| `@tiptap/markdown` 做往返 | ADR 0006 已实测：16 个 fixture 仅 1 个逐字节一致，且无任何原文偏移能力，配置无法绕过 |
| 按数组下标追踪块 | 删除/插入块后整体错位，把未编辑块误判为脏（本卡实测复现） |
| 纯 LCS 当对齐结果 | 把「改写」拆成「删除+新增」，撤销后无法恢复干净状态（本卡实测复现） |
| 用 `remark-stringify` 统一重新序列化全篇 | 实测其自身往返也不保真：`*`→`-`、setext→ATX、表格重排 |
| 给每块存 `hash` 而非两个文本 | hash 只能回答「是否变」，无法区分「编辑」与「恢复原样」 |

## 验收

### 逐条对照手册 04

| 验收项 | 结果 | 证据 |
|---|---|---|
| 全部样例「打开 → 不编辑 → 保存」逐字节不变 | ✅ **60/60 fixture 全部通过** | `packages/editor/tests/fixtures.test.ts`，用 `Buffer.equals` 逐字节比较 |
| 只编辑某一块时，diff 只包含这一块 | ✅ | 同上文件「只编辑一块时 diff 只包含这一块」4 个用例，含「改标题不影响表格冒号对齐」 |
| 50 个以上往返测试样例 | ✅ **60 个** | `eval/markdown-fixtures/`（60 个 `.md`） |

### fixture 覆盖的漂移类型（ADR 0006 要求全含）

setext 标题、`*` 无序列表、`~~~` 围栏、表格对齐冒号、`_`/`__` 强调、frontmatter、双链 `[[ ]]`、`> [!note]` 提示块、CRLF、结尾无换行——另有 BOM、缩进代码、嵌套引用、引用式链接、脚注、转义字符、长段落、多空行等共 60 个场景。

### 测试与覆盖率

- `pnpm test`：**40 文件 / 374 测试全通过**
- editor 覆盖率：**97.14% 语句 / 82.50% 分支 / 100% 函数 / 98.91% 行**（四项 ≥ 80%）
- `pnpm check` 六步全绿（129 modules / 374 deps、113 文件行数合规、gitleaks 16 commits `no leaks found`）
- `pnpm test:e2e` 3+5+1 组全绿

## 影响

**对手册 04 的修改（本卡落地 ADR 0006/0007 的建议）**：见本次提交对 `04-editor.md` 的改动——把「优先用 `@tiptap/markdown`…**需验证**」改成带实测结论的确定表述，补上 `sourceRange` 即 mdast `position.start/end.offset`、块间 gap 与末尾换行也要保留、**未编辑块不得交给任何 serializer**。

**对手册 13 的修改**：新增「三处选型冲突」与「逐卡复用映射」两节，把「参考思路，不要复制代码」落实成可查的表——每张卡开工前查对应旧文件，搬逻辑不搬模板。

**对其他卡**：

- **ED-02**（源码模式/分栏/大纲/查找替换）：直接用 `parseMarkdown` 的 `blocks` 做大纲（`type === 'heading'`）；源码模式与 WYSIWYG 切换时用 `EditorSession.replaceDoc` 重新对齐即可，块身份逻辑已就绪。
- **ED-04**（命令菜单/拖拽/公式/Mermaid/脚注）：按 ADR 0007 往 `createEditorExtensions` 里加官方 MIT 包，本卡的 `SUPPORTED_BLOCK_TYPES` 需同步扩充。
- **ED-05**（双链/标签/反链）：双链目前在 fixture 里只保证「原样保留」，WYSIWYG 语义化需要 3 个自写插件（ADR 0006 第 4 点），留给 ED-05。
- **EXP-01 / IMP-03**：属于「新建/重写文件」，用 `stringifyMarkdown` 走 serializer，需先定统一输出风格。
- **UI-01 / ED-02**：`EditorSession.onChange` 已经能给出 `{ dirty, changedIndices, blockCount }`，状态栏「已保存/未保存」与变更清单可直接消费。

## 遗留与风险

- **未接真实 Tiptap 实例**：本卡交付的是纯逻辑层（解析/映射/对齐/保存）+ 扩展清单，**没有在真实 `Editor` + DOM 里跑过**。ProseMirror 的 `Transaction`/`step` 真实编辑序列（尤其是 IME 组合输入、跨块选择、拖动块）需要在 ED-02 接入 UI 时复测；本卡的 `replaceDoc` 接口就是为这条路径准备的。
- **中途插入块的保存位置**：`save()` 里新增块走 `appended`（追加到末尾）。`replaceDoc` 会把「中途插入」识别为改写配对，因此实际不会走到 appended；但如果将来支持「在文档中间插入全新块」，需要把 `serializeDocument` 的 `appended` 升级为「按位置插入」。
- **重复内容的块无法精确区分**：两个内容完全相同的段落只删一个时，`alignBlocks` 无法判断是哪一块（文本不可区分），只能保证「保留数/删除数」正确。这不影响保真输出（两块内容相同），但会影响「哪一块算脏」的展示。
- **`remark-frontmatter` 等 3 个依赖已装但未使用**：为 ED-02/ED-04 预留，若届时确定不用应在那一卡移除，避免白名单膨胀。
- **Tiptap 版本必须整组升级**：peer 要求精确同版本，升 3.34.0 以外任一版本都要整组升并重跑 fixture。
- 旧仓库泄露的 Tiptap Pro token 吊销**仍是人工事项**，与本卡无关，不得据此关闭 STATUS 待办。
