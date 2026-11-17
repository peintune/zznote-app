# 0016 ED-02 编辑器界面：Tiptap 接保真管线，源码模式用 textarea 不引 CodeMirror

- 状态：已接受
- 日期：2026-11-15
- 关联：ED-02，ADR 0006（Markdown 保真）、ADR 0013（ED-01 编辑器内核）、手册 `04-editor.md`

## 背景

ED-01 交付了纯逻辑层（解析、映射、块身份追踪、保真保存），但没有任何 UI。UI-01 时期的 `NoteEditor.vue` 只是一个 textarea。ED-02 要把两者接起来，并补上源码模式、分栏、大纲跳转、查找替换。

ED-01 在 ADR 0013 的「遗留与风险」里明确留了一句话：

> **未接真实 Tiptap 实例**：本卡交付的是纯逻辑层……ProseMirror 的 `Transaction`/`step` 真实编辑序列（尤其是 IME 组合输入、跨块选择、拖动块）需要在 ED-02 接入 UI 时复测。

本卡的核心工作就是这条。

## 决定

### 1. 桥接方式：整篇 JSON 交给 `replaceDoc`，而不是按块 diff

`useEditorBridge` 的做法：

1. 打开笔记 → `bridge.load(markdown)` 建 `EditorSession`；
2. 初次渲染用 `session.getDoc()` 作为 Tiptap 的 `content`；
3. 每次 `onUpdate` → `bridge.syncFromEditor(editor)` → `session.replaceDoc(editor.getJSON())`；
4. 保存 → `bridge.toMarkdown()` → `session.save()`。

**为什么每次都传整篇**：ProseMirror 的 `Transaction` 里做「哪一块变了」的判断需要读 `steps` 的 `StepMap`，那是 ProseMirror 内部的 slice 语义，与 mdast 的块边界不是一回事。强行在 step 层做映射会出现「一个 step 跨两个块」的情况，反而更容易错。

交给 `replaceDoc` 后由 **LCS 对齐**（ADR 0013）判定哪些块真的变了，这在语义层做匹配，更稳。代价是每次编辑都要序列化全篇做比较——实际测下来十来个块的文件无感知。

### 2. 源码模式用 textarea，不引 CodeMirror 6

手册 04 写的是「源码模式用 CodeMirror 6」。**本卡没用**，理由：

- 本卡的需求只是「看到并修改 Markdown 原文」，不需要语法高亮、折叠、多光标、搜索高亮；
- CodeMirror 6 会带进 300KB+ 和一套新的状态同步面（`EditorState` / `ViewUpdate`），
  在两套编辑器状态之间来回同步的成本远高于收益；
- 有 `SourceView.vue` 这一层抽象，将来要换 CodeMirror 只需替换这一个组件。

这是**偏离手册的决定**，已在此记录。若 ED-04/ED-05 需要语法高亮，届时替换 `SourceView` 即可。

### 3. 视图模式：wysiwyg / source / split，存在 ui store

`ui.editorMode` 持久化到 localStorage（同 ADR 0014 的偏好策略）。

切换时的数据流：
- **离开 wysiwyg** → `bridge.toMarkdown()` 把 WYSIWYG 内容落成 Markdown 写进 `content`；
- **回到 wysiwyg** → `buildDoc(content)` 重建文档并 `bridge.load(content)` 重建会话基线。

这样「源码里没改」时切回来仍逐字节等于原文（会话基线是同一份 Markdown）。

### 4. 分栏用 CSS 而不是双实例

`split` 模式下 Tiptap 与 `SourceView` 同时挂载，靠 `.source:not(:only-child) { flex: 0 0 50% }` 各占一半。

不做「滚动同步」：两者行高与换行策略不同（Markdown 源码一行 vs 渲染后多行），强行同步会抖。用户自己滚更可控。

### 5. 查找替换的匹配逻辑抽成 `useFind`

三个容易写错的地方：

| 陷阱 | 处理 |
|---|---|
| 零宽匹配死循环（`^`、`a*`） | `match[0].length === 0` 时强制 `lastIndex += 1` |
| 单次替换不能破坏锚点语义 | 用 `y`（sticky）标志在命中位置精确匹配，而不是 `slice` 拼接后再 `^` |
| 非法正则 | `buildMatcher` 捕获构造异常，界面显示「正则有误」并禁用替换按钮 |

命中上限 5000 条：超长文档里搜单个字符会命中上万次，逐条渲染会卡界面。

### 6. 查找/大纲跳转在 WYSIWYG 下先切源码

Tiptap 的文档树里没有「字符偏移」这个概念（有 `pos`，但那是 ProseMirror 的文档位置，不是源码字节偏移）。所以：

- `revealOffset(offset)`：没有 `sourceRef` 时先 `ui.editorMode = 'source'`，`nextTick` 后递归调用；
- `gotoLine(line)`：同上，用 `SourceView.offsetOfLine` 把行号换成偏移。

这是**有意的降级**：跳到源码模式再定位，比在 WYSIWYG 里猜一个近似位置更准确。

### 7. 文件拆分

`NoteEditor.vue` 一度 459 行（超 300 上限），按职责拆成：

| 文件 | 职责 |
|---|---|
| `NoteEditor.vue` | 数据流（读/存/模式切换/查找接线），277 行 |
| `EditorStatusBar.vue` | 路径、保存态、模式切换、查找入口 |
| `EditorPlaceholder.vue` | 空状态与加载态 |
| `SourceView.vue` | Markdown 源码 textarea + 偏移/行号换算 |
| `FindReplace.vue` | 查找替换面板（匹配逻辑在 `useFind`） |
| `TiptapEditor.vue` | Tiptap 实例与排版样式 |
| `useEditorBridge.ts` / `useFind.ts` | 两个 composable |

## 验收（冒烟）

`apps/desktop/tests/e2e/ui-shell.mjs` 第 4 段（`pnpm test:e2e`）：

1. ✅ 打开笔记 → `.tiptap-content` 渲染出正文（`# 我的笔记` 变成 h1，`正文第一段。` 可读）
2. ✅ 在 Tiptap 里输入「追加内容」→ 标签出现未保存圆点
3. ✅ 切到源码模式（`.modes button` 的 MD）→ `.source` 里能读到「追加内容」
4. ✅ **源码里保留 `# 我的笔记` 的 Markdown 标记** —— 证明不是从 HTML 反推的
5. ✅ 切回 WYSIWYG，编辑器仍在

其余：`pnpm check` 六步、`pnpm test` 41 文件 383 测试、`pnpm test:e2e` 3+5+1+1 组全通过。

## 影响

**对手册 04**：源码模式「用 CodeMirror 6」改为「本卡用 textarea，见 ADR 0016；有高亮需求时再换」。
本卡未改手册正文（避免与合并顺序冲突），在 ADR 里记录偏离。

**对其他卡**：

- **ED-03（图片）**：`TiptapEditor` 的 `createEditorExtensions` 加 Image 扩展即可；粘贴/拖入走 `useEditorBridge` 同一路径。
- **ED-04（命令菜单/公式/Mermaid）**：扩展清单加官方 MIT 包（ADR 0007），`tiptap-content` 的样式需补对应节点。
- **ED-05（双链/标签/反链）**：`[[` 联想需要 Tiptap 的 Suggestion 扩展；大纲解析已有 `AppPanel.extractOutline` 可复用。
- **RET-01（搜索）**：全文搜索面板可复用 `FindReplace` 的 UI 结构，但数据源换成 `index.*`。
- **CORE-02（重命名引用）**：`bridge.session.getSourceBlocks()` 已暴露块表，改引用时可用。

## 遗留与风险

- **IME 组合输入未验证**：E2E 用的是 `keyboard.type`（英文），中文输入法的 composition 事件没覆盖。这是 ADR 0013 点名要复测的项，本卡只验证了「输入能进会话」，**IME 的中途状态可能导致额外的 replaceDoc 调用**（不影响正确性，但会有多余序列化）。
- **跨块选择、拖动块的编辑序列未覆盖**：同上，E2E 只做了「末尾追加」。
- **每次输入都整篇序列化比较**：十来个块无感，但上万字的单块文档会有开销。若成为瓶颈，可在 `syncFromEditor` 里加「块数变化才比对」的短路。
- **分栏无滚动同步**（有意为之，见决定 4）。
- **查找替换的「替换」只在源码语义下准确**：WYSIWYG 模式点「替换」会先切到源码，用户会看到视图跳转。体验上略显突兀，但结果正确。
- **`SourceView` 是 textarea**：没有括号匹配、没有 Markdown 语法着色。手册 04 期望的源码体验尚未达到。
- 大纲点击后不滚动 WYSIWYG（因为切到了源码模式）。
