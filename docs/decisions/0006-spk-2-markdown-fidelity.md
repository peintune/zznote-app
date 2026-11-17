# 0006 SPK-2 Markdown 往返保真：采用 remark + 原文切片，不用 `@tiptap/markdown`

- 状态：已接受
- 日期：2026-11-14
- 关联：M0-04 / SPK-2，手册 `04-editor.md` 第 5–9 行、12 的 ED-01 / IMP-03 / EXP-01

## 背景

手册 04 把「打开 → 不编辑 → 保存逐字节不变；只重新序列化编辑过的块」列为硬指标（规则 11 也是硬性规则），并写了「方案选择：优先用 `@tiptap/markdown`；如果做不到块级原文保留，就自己用 remark（mdast）写 parse 和 serialize，写 ADR 说明。**需验证**」。

同时规则 8 禁止依赖需要私有源 token 的包，规则 17 要求装完跑过再下结论。本卡要回答：`@tiptap/markdown` 3 能不能保真？不能的话 remark 路线是否真的可行、代价多大。

## 决定

1. **不用 `@tiptap/markdown` 承担往返保真**。Tiptap 3 仍是 WYSIWYG 编辑器内核，但 Markdown ↔ 编辑器文档的 parse / serialize 由自写 remark（mdast）管线负责。
2. **保真机制固定为「原文切片，而不是更好的 serializer」**：解析时用 mdast 顶层块的 `position.start.offset` / `position.end.offset` 记录 `sourceRange`，连同**块间 gap 与文档末尾换行**一起保留原文切片；保存时未编辑块直接 `md.slice(start, end)` 原样输出，只有被编辑的块才重新序列化。**任何未编辑块都不得交给 serializer**（实测 `remark-stringify` 自身也会漂移）。
3. 采用 `unified` + `remark-parse` + `remark-gfm` + `remark-stringify`（实测 11.0.5 / 11.0.0 / 4.0.1 / 11.0.0，全 MIT，闭包 69 包 / 5.2 MB）。序列化器只用于「编辑过的块」和「新建文件 / 导入 / 导出」。
4. Obsidian 私有语法（双链、提示块、图片宽度、frontmatter）：**保真目标本身不需要自写扩展**（未编辑块只是原文切片，语义不理解也不影响）；语义化 WYSIWYG 需要 3 个自写插件，留给 ED-01 / ED-04 设计。
5. `eval/markdown-fixtures/` 的 50+ 样例必须包含本次实验里全部漂移类型（`*`/`_`、setext、`~~~`、表格对齐、结尾换行、CRLF、提示块、双链、frontmatter），并做逐字节比较。

## 备选方案

| 方案 | 结果 |
|---|---|
| `@tiptap/markdown@3.34.0` | **16 个往返 fixture 仅 1 个逐字节一致**；`*`→`-`、`_`→`*`、setext→ATX、`~~~`→反引号、表格重排、结尾换行丢失、CRLF→LF、`[!note]`→`\[!note\]`、双链被转义、frontmatter 被误解析成标题。且类型定义与源码里**没有任何**块级 `position` / `sourceRange` / `offset`，`getMarkdown()` 是从 Tiptap JSON 全量重渲染 —— 架构性限制，配置无法绕过 |
| 给 `@tiptap/markdown` 打补丁记录原文 | 需要改底层 `marked` lexer 与 Tiptap 扩展，维护成本高于自写管线，且仍要维护双向映射 |
| 完全自写 Markdown 解析器 | 不必要：mdast 的 `position` 已精确覆盖 CommonMark + GFM，实测含 CRLF 也精确 |

## 证据

全部原始输出见 [`evidence/SPK-2-markdown-fidelity.md`](evidence/SPK-2-markdown-fidelity.md)。

- 安装实测：`@tiptap/markdown` 及 core/pm/starter-kit/table 均 **3.34.0 / MIT**，底层 `marked 17.0.6`，公共 npm 直接可装、**无私有源或 token**。往返方法用 `MarkdownManager.parse()` → `serialize()`，与 `editor.getMarkdown()` 同源（`Extension.ts:185-187`）。
- 架构证据：`MarkdownManager.ts:382-408` 只返回 `{type:'doc',content}`；`:216-223` 原文被换成 JSON；`core/index.d.ts:2178` 的 `MarkdownToken` 只有 `raw` 无位置；`:2245-2256` 的 `MarkdownParseResult` / `RenderContext.index` 是节点序号不是源码偏移；全包无 `sourceRange`；底层 `marked.lexer()` token 也无 `position/offset/end`。
- remark PoC：6 个顶层块的 `md.slice(start,end).length === end-start` 全 true；只替换 index=1 的列表块后 `out === expected`（逐字节）**true**，其余 5 块全部不变；表格冒号、`~~~`、`> [!note]`、`[[双链]]`、`![[x|300]]` 原样保留；CRLF 文档重建 true（176/176 字节、17/17 个 CRLF），替换一块后仍 true。
- 对照组：`remark-stringify` 自身往返**也不保真**（`false`）→ 证明保真来自 offset 切片而非 serializer 质量。

## 影响

**对手册 `04-editor.md` 的修改建议**（本卡范围不含手册，留给 ED-01 落地时执行）：

- 第 8 行「优先用 `@tiptap/markdown`…**需验证**」改成：

  > - 方案选择（SPK-2 / ADR 0006 已验证）：**不用 `@tiptap/markdown` 做块级原文保留**。实测 3.34.0 的 `parse()` 经 `marked` 转成 Tiptap JSON 后丢弃原文、`getMarkdown()` 从 JSON 全量重渲染，不保留任何原文位置；16 个往返 fixture 仅 1 个逐字节一致。改用 **remark（mdast）自写 parse / serialize 管线 + 原文切片**。

- 第 7 行「为每个顶层块记录原文范围（`sourceRange`）」补充：

  > `sourceRange` 即 mdast 的 `position.start.offset` / `position.end.offset`；块间空隙（gap）与文档末尾换行也要原样切片拼接；保存时未编辑块用 `md.slice(start, end)` 直接输出，**不能把未编辑块交给任何 serializer**（实测 `remark-stringify` 自身也会漂移）。CRLF 由 offset 切片天然保留。

**对其他卡**：ED-01 需要额外维护「mdast 节点 ↔ Tiptap JSON 节点」双向映射，以及编辑后块身份追踪（决定哪些块算「被编辑」）——这是本方案最大的实现成本，PoC 未覆盖，须在 ED-01 方案里明确；IMP-03（旧 `.tnote` 迁移）与 EXP-01（导出）属于「新建/重写文件」，仍需 serializer 且要定义统一输出风格；`eval/markdown-fixtures` 的 50+ 往返测试是 ED-01 的验收核心。

## 遗留与风险

- 未验证：真实 `Editor` + DOM 路径（本卡用同源 `MarkdownManager` 验证）、`remark-frontmatter` 及第三方 Obsidian 插件（未安装，不作断言）、Tiptap Pro（规则 8，未安装）。
- 最大风险是**编辑状态与 sourceRange 的对应**：用户拆分/合并块、跨块选择、撤销重做后，如何判定哪些原文片段失效，PoC 没有覆盖，ED-01 必须设计并写测试。
