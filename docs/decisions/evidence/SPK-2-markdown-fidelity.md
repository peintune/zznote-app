# SPK-2 证据：`@tiptap/markdown` 块级原文保留

日期：2026-11-14。实验在独立临时目录 `/tmp/zz-spike-2/` 完成，**未修改仓库任何文件 / lockfile**。完整 268 行报告见该目录 `notes.md`（临时产物，不入库）。

## 安装实测

```
@tiptap/markdown 3.34.0
@tiptap/core / @tiptap/pm / @tiptap/starter-kit / @tiptap/extension-table 均 3.34.0
底层 marked 17.0.6
```

44+1 个包 **license 全部 MIT**；peer 要求 `@tiptap/core` + `@tiptap/pm` 精确同版本；tarball 全部来自 `registry.npmjs.org`，**无需私有源或 token**。

## 往返实测：16 个 fixture 仅 1 个逐字节一致

方法：`new MarkdownManager({ extensions: [StarterKit, TaskList, TaskItem, TableKit] })`，对每个 fixture 执行 `mgr.parse(md)` → `JSONContent` → `mgr.serialize(json)`，用 `Buffer.equals` 逐字节比较。该路径与 `editor.getMarkdown()` 同源（`@tiptap/markdown/src/Extension.ts:185-187`：`getMarkdown = manager.serialize(editor.getJSON())`）。

| fixture | 原文 → 输出漂移 |
|---|---|
| 无序列表 `*` | `*` → `-` |
| 强调 `_x_` | `_` → `*` |
| setext 标题 | `===` → `#` |
| 代码围栏 `~~~` | `~~~` → 三个反引号 |
| GFM 表格 | 对齐冒号与列宽被重排 |
| 结尾换行 | 普遍丢失 |
| CRLF | 被改成 LF |
| 提示块 `> [!note]` | → `\[!note\]` |
| 双链 `[[笔记]]` | → `\[\[笔记\]\]` |
| frontmatter | 被误解析成 `## title: Test` |
| 行尾双空格 + `\n\n` 结尾（F15） | **唯一通过** |

## 为什么做不到：架构性限制（10 条证据摘录）

- `MarkdownManager.ts:382-408`：`parse()` 用 `marked` 生成 token 后只返回 `{ type: 'doc', content }`。
- `MarkdownManager.ts:216-223`：原始字符串在此被替换成 JSON，不再保留。
- `core/index.d.ts:2178` 的 `MarkdownToken` 类型只有 `raw`，**没有** `position` / `offset`。
- `core/index.d.ts:2245-2249` 的 `MarkdownParseResult` 同样无位置；`:2250-2256` 的 `RenderContext.index` 是节点在父节点里的序号，不是源码偏移。
- 全包 grep 无 `sourceRange` / `start.offset` / `end.offset`；`position` 只出现在 `Extension.ts:138` 的 `insertContentAt(position, ...)`（ProseMirror 文档位置）和 `MarkdownManager.ts:273` 的注释里。
- 底层 `marked@17.0.6` 的 `lexer()` token keys 为 `heading: [type, raw, depth, text, tokens]`、`list: [type, raw, ordered, start, loose, items]`，实测 `含 position/offset/end 字段: false`。

结论：`getMarkdown()` 是从 JSON 全量重渲染，配置无法绕过。

## 备选方案 PoC：remark + mdast `position` 切片

安装实测：`unified 11.0.5` / `remark-parse 11.0.0` / `remark-gfm 4.0.1` / `remark-stringify 11.0.0`，**全部 MIT**，闭包 **69 包 / 5,348 KB**，与 Tiptap 闭包（45 包 / 13.53 MB）交集 0。

```js
// 顶层块自带精确 offset；按块切片 + 保留块间 gap，只替换一个块
const out = rebuild(text, nodes, editIdx, repl);
// out === expected（逐字节）: true
```

实测结果：

- 6 个顶层块的 `md.slice(start, end).length === end - start` **全部 true**。
- 只替换 index=1 的 list 块后，`out === expected` **true**；其余 5 个未编辑块（heading / table / blockquote / paragraph / code）逐字节不变 **true**。
- 表格对齐冒号、`~~~` 围栏、`> [!note]`、双链、图片宽度 `![[x|300]]` **全部原样保留**。
- CRLF 文档：按块切片重建 `true`（长度 176/176，CRLF 17/17）；替换一块后仍 `true`，CRLF 17/17。
- 重要对照：`remark-stringify` **自身**往返也逐字节不保真（`-`→`*`、`_`→`*`、表格重排、`~~~` 改动、双链转义）→ 保真必须靠 `position` 切片，**未编辑块绝不能交给任何 serializer**。

## 代价与未验证

- 只要求"打开 → 不编辑 → 保存逐字节不变"：**0 个自写扩展**（语法被当成 text 也不影响 offset 切片）。语义化 WYSIWYG 才需要 3 个自写插件（双链 / 提示块 / 图片宽度）。
- 未验证：`remark-frontmatter`、第三方 Obsidian 插件（未安装，不作断言）；真实 `Editor` + DOM 路径（用同源 `MarkdownManager` 验证）；Tiptap Pro（规则 8 禁止，未安装）。
