# 0018 ED-04 命令菜单与扩展：斜杠命令、折叠块、KaTeX 公式，emoji 不引完整短码表

- 状态：已接受
- 日期：2026-11-15
- 关联：ED-04，ADR 0007（Tiptap 扩展全 MIT）、ADR 0013（ED-01 内核）、手册 `04-editor.md`

## 背景

手册 04 的「基础块」清单里还有几项 ED-01/ED-02 没交付：提示块（callout）、折叠块、数学公式、Mermaid、脚注，以及「命令菜单」这个交互。ADR 0007 已实测这 6 类扩展在 Tiptap 3.34.0 里**全部 MIT、公共 npm 直接可装、无 Pro 依赖**，本卡把它们接上。

## 决定

### 1. 命令注册表是一份数据，同时驱动三处

`packages/editor/src/commands.ts` 导出 `COMMANDS` 数组，每条是 `{ id, label, slash, group, keywords, run }`。

同一个数组喂给：
- **斜杠菜单**（输入 `/` 后过滤）
- 工具栏下拉（`groupCommands` 分组）
- 快捷键提示（未来）

这样「菜单里看到什么」和「实际能执行什么」不会漂移——这是这类注册表唯一的价值。

`run` 接收一个最小的 `CommandRunner` 接口（只声明用到的链式方法），而不是完整的 Tiptap `Editor`。**好处是可以在 Node 里用 Proxy 造一个假 runner 单测**，不用 mock 整个 Editor。

### 2. 斜杠菜单用 fixed 定位，不挂在 contenteditable 内

ProseMirror 的富文本结构不适合塞入非文档节点。做法：

1. `onUpdate` 里检查「刚输入的字符是不是 `/`」且前一个字符是段首或空白；
2. 用 `view.coordsAtPos(from)` 拿光标视口坐标；
3. 菜单 `position: fixed` 渲染在 body 层，`z-index: 150`。

判断前一个字符踩过一个坑：`doc.textBetween(from-2, from-1)` **跨块时会返回 `blockSeparator`（默认 `'\n\n'`）**，不能整串比较，要取 `.slice(-1)`。

### 3. 公式必须用扩展的 `insertBlockMath` / `insertInlineMath`

最初用 `insertContent('$$\n...\n$$')`，结果插进去的是**纯文本** `<p>$$...</p>`，KaTeX 完全没渲染。

原因：`Mathematics` 是 `Extension`（不是 `Node`），它靠 **input rule**（用户手打 `$$` 时触发）或**命令**来创建 `blockMath` / `inlineMath` 节点。`insertContent` 传字符串走的是文本插入路径，绕过了转换。

改用 `editor.insertBlockMath({ latex })` / `insertInlineMath({ latex })` 后正常。

### 4. `@tiptap/extension-details` 必须用**具名导入**

单包导出三个独立 Node：`Details` / `DetailsContent` / `DetailsSummary`，但 **default 只有 `Details`**。

我最初写成三行 `import Details from ...` / `import DetailsContent from ...` / `import DetailsSummary from ...`，三行拿到的都是同一个 `Details` 对象，运行时直接报：

```
[tiptap warn]: Duplicate extension names found: ['details']
SyntaxError: No node type or group 'detailsSummary' found
```

改为 `import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'` 解决。这是教科书级的「单包多导出踩 default」错误，已在代码注释里写明。

### 5. 折叠块渲染成 `div[data-type="details"]`，不是原生 `<details>`

扩展用 NodeView 渲染，DOM 结构是：

```
div[data-type=details] > button + div > summary + div[data-type=detailsContent]
```

所以样式与 E2E 断言都要用 `[data-type='details']`，不能用 `details` 标签选择器。

### 6. emoji 只用 36 个常用短码，**不用 `gitHubEmojis`**

`gitHubEmojis` 会 import 整个 `emojibase-data`（**49MB 源，打包后约 700KB**）。为 emoji 让主包翻倍不值得。

改为手写 36 个高频 emoji（状态标记、表情、常见符号）。`EmojiItem` 的形状是 `{ name, emoji, shortcodes: string[], tags: string[] }`——注意是 `shortcodes`（复数）、`name` 是存进节点的属性。

**未做完整短码表时，`:tada:` 这类不在表里的短码不会转换**。需要时再改成懒加载（`import('emojibase-data/...')`）。

### 7. 拖拽手柄由渲染层注入 DOM

`createEditorExtensions` 的 `dragHandleRender` 参数而不是 `dragHandle: boolean`。

原因：`packages/editor` 的 tsconfig **没有 DOM lib**（AGENTS.md 规定 core/index/editor 不能依赖 DOM，MCP 与评测脚本要复用它们）。包内写 `document.createElement` 会让 `pnpm check:types` 失败。

用「注入工厂 + `as never` 断言」把 DOM 责任推给渲染层，包本身保持 DOM-free。

### 8. 编辑器样式抽到独立 CSS

规则超过 200 行，留在 SFC 里会把 `TiptapEditor.vue` 推过 300 行上限。

抽到 `styles/editor.css`，同时把 `:deep()` 改成普通选择器 + `.tiptap-host` 前缀。**抽取时踩了一个坑**：用正则批量删 `:deep(` 会把 `)` 留下来，生成 `.tiptap-host .tiptap-content) {` 这种非法 CSS，Vite 的 lightningcss 直接报 `Unexpected token CloseParenthesis`。正确做法是用能匹配嵌套括号的正则整体替换。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 用 `@tiptap/suggestion` 做斜杠菜单 | 需要额外注册 plugin + 处理 decoration，本卡的 fixed 定位方案更简单且可控 |
| 用 `insertContent('$$...$$')` 插公式 | 只会插入纯文本，不创建 math 节点（本卡实测） |
| `import DetailsContent from '@tiptap/extension-details'` | default 导出就是 `Details`，三行 default import 拿到同一个对象 |
| 用 `gitHubEmojis` | 引入 49MB 的 emojibase-data，打包 +700KB |
| 在 editor 包里直接 `document.createElement` | 破坏「editor 不依赖 DOM」的约束，类型检查会失败 |
| 保留 `:deep()` 在 SFC 里 | 组件超 300 行上限 |

## 验收（冒烟）

`apps/desktop/tests/e2e/ui-shell.mjs` 第 8、9 段（`pnpm test:e2e`）：

1. ✅ 在新段落输入 `/` → `.slash` 菜单出现
2. ✅ 输入 `details` 过滤 → 回车 → 菜单关闭，编辑器里出现 `[data-type="details"]`
3. ✅ 再输入 `/mathblock` → 回车 → 出现 `.katex` 元素（KaTeX 真渲染）

`packages/editor/tests/commands.test.ts`（21 个用例）：id 唯一、斜杠词不重复、手册 04 要求的能力都在、过滤排序、分组、每条命令执行不抛异常、公式走 `insertBlockMath` 而非 `insertContent`。

## 影响

**对包体积**：renderer bundle 从 1.0MB 涨到 **1.56MB（gzip 397KB）**。主要来自 KaTeX（含字体与符号表）与 ProseMirror 的 6 个新扩展。`vite.config.ts` 的 `chunkSizeWarningLimit` 调到 2000，理由是**本地 file:// 加载，没有网络传输成本**，加载时间由磁盘决定。

**对其他卡**：

- **ED-03（图片）**：`FileHandler` 扩展已注册（`onDrop`/`onPaste` 是空实现，注释说明「ED-03 会接管」），接上就能拖入图片。
- **ED-05（双链）**：`commands.ts` 是加 `[[` 命令的地方；`filterCommands` 的 keywords 机制可复用。
- **ED-06（模板）**：命令注册表可以扩一组 `group: 'template'`。
- **EXP-01（导出）**：`blockMath` / `details` / `emoji` 节点需要 serializer 支持，否则导出时会退化成纯文本（当前 `mapping-reverse.ts` 不认识它们）。

## 遗留与风险

- **Mermaid 只是插入 ```mermaid 围栏**，没有实时预览。手册 04 要求「编辑和预览切换」，需要额外的 Mermaid 渲染组件（`mermaid` 包 12.3.0 是 MIT，但会再 +400KB）。本卡只保证语法能落盘。
- **提示块（callout）没做**：手册 04 的 `[!note]` 语法目前只靠 ED-01 的原文切片保留，WYSIWYG 里显示为普通引用块。真正的 callout 需要自写节点（Tiptap 无官方 callout）。
- **脚注只是插入 `[^1]` 文本**，不是真正的脚注节点。
- **表格扩展没装**：`SUPPORTED_BLOCK_TYPES` 里列了 `table`，但 `@tiptap/extension-table` 未安装。ED-01 的映射层能处理 GFM 表格（只读展示），但 WYSIWYG 里不能编辑表格。这是**已存在的不一致**，需要单独一张卡补。
- **emoji 只有 36 个**（见决定 6）。
- **`onTocUpdate` 已接但没人消费**：目录数据还没有渲染目标（右侧面板的大纲是从 Markdown 源码解析的，见 `AppPanel.vue`）。两套大纲逻辑将来要合并。
- **每个扩展都会增加 schema**，Markdown 往返的 fixture 未覆盖 `blockMath`/`details` 的序列化（`mapping-reverse.ts` 不认识这两个节点，会退化成段落）。
