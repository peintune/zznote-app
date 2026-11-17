# 0055 UI-04 人工测试的八项修复：Proxy 不能过 IPC、图片路径要过协议、分栏是左源码右预览

- 状态：已接受
- 日期：2026-11-16
- 任务卡：UI-04（人工测试反馈驱动）

## 背景

UI-03 交付后人工测试报回八条问题。逐条定位后，其中**三条是真正的 bug**：

| # | 反馈 | 真实原因 |
|---|---|---|
| 1 | 不同类型文件要不同颜色不同图标 | 树里只有「目录 / 笔记」两种图标 |
| 2 | 保存报 `An object could not be cloned.` | `ref` 包过的版本对象是 Proxy，结构化克隆复制不了 |
| 3 | 左上角别放开关和目录名，改左下角悬浮 | —— |
| 4 | 右上角别放设置 | 设置已在侧栏底部，顶栏那个是重复入口 |
| 5 | 粘贴的图片显示不出来 | 相对路径被解析成 `zznote-file://app/`（应用资源域），必然 404 |
| 6 | WYSIWYG 看不懂 | 直接用了英文术语 |
| 7 | 分栏右边改了左边不实时 | 只在切模式时单向刷一次 |
| 8 | 代码文件没有语法高亮 | 没装 highlighter，`TextViewer` 是纯 textarea |

## 决定

### 1. 保存报错的根因是 Vue 的 Proxy，不是 IPC 契约

`version = ref<{hash,mtimeMs,size}>(...)` 里放对象时，`version.value` 是 **Proxy**。
Electron 的 IPC 走结构化克隆，`structuredClone(proxy)` 直接抛 `DataCloneError`
——**即使 Proxy 包的是普通对象**。

修法不是「改成 `JSON.parse(JSON.stringify())`」（会丢 `undefined`、把 `Date` 变字符串、
循环引用直接抛），而是**浅解构**：版本、目录项、设置项都只有一层，展开运算符读一遍
get trap 就得到真正的普通对象。

抽出 `lib/ipc-payload.ts` 的 `plainVersion` / `cloneable`，并在测试里用
`expect(() => structuredClone(x)).toThrow()` 钉住这个约束——以后有人把
`plainVersion` 的调用删掉，测试立刻红。

**同类问题**：`PropsEditor` 也在传 `fresh.version`，虽然当前是 IPC 反序列化后的
普通对象（不会报错），但一并改成 `plainVersion`，避免日后被改成 `ref` 时重现。

### 2. 图片显示：只改渲染的 src，绝不改节点属性

`<img src="附件/a.png">` 在 `zznote-file://app/index.html` 页面里会被解析成
`zznote-file://app/附件/a.png` —— **app 域**是应用自带静态资源，不是笔记库域，
必然 404。

正确做法是在 `Image` 扩展的 `renderHTML` 里把相对路径映射成
`zznote-file://vault/<相对路径>`（主进程协议按 hostname 分流，见 `main/protocol.ts`）。

**关键约束**：`node.attrs.src` 必须始终是 Markdown 里的相对路径。
如果直接改属性，保存后 Markdown 会写成 `![x](zznote-file://vault/附件/a.png)`，
换台机器或用 Obsidian 打开就全是断图——这是这类 bug 最常见的错误修法。

`assetUrl` / `assetSrc` 成对存在，前者负责显示、后者负责存回，单测覆盖往返一致。

### 3. 分栏顺序：文档写的是「左源码右预览」，实现反了

原模板 `TiptapEditor` 在前，实际渲染成「左预览右源码」，与手册 04 相反。
用户改右边 Markdown 时，左边的预览（他以为是预览的部分）纹丝不动——反馈里的
「修改分栏右边，左边没有实时显示」就是这么来的。

修法两件事：
1. 模板顺序改成 `SourceView` 在前；
2. 加 `content` 的防抖 watcher，把源码改动推回编辑器。

防两个坑（都写在 `composables/useSplitSync.ts` 的注释里）：
- **回环**：编辑器改 → content 变 → 重建文档 → 又更新。用 `markEditorOrigin()`
  标记「这次变化来自编辑器」，只消费一次。
- **光标跳动**：每敲一个字都 `setContent` 会把选区重置到文首，所以 200ms 防抖。

### 4. 语法高亮用 lowlight，字体与输入层分离

装 `lowlight`（highlight.js 的 AST 封装，MIT）+ `@tiptap/extension-code-block-lowlight`。
只用 `common` 语言集（37 种）：全量 `all` 会让主包多 1MB 以上，而笔记里的代码块
99% 是 js/ts/python/bash/sql/json。

**编辑器里的代码块**：`StarterKit` 与 `CodeBlockLowlight` 都注册名为 `codeBlock`
的节点，必须二选一，否则报 `Duplicate extension names`。

**代码文件查看器**：`TextViewer` 原是纯 `<textarea>`，加高亮要动结构。选**镜像层**
方案（底层 `<pre><code>` 显示颜色，顶层透明文字的 textarea 收输入），而不是引
CodeMirror：后者更全能但要 300KB+，而诉求只是「看代码有颜色」。代价是两层必须
共享字体/行高/换行/内边距——所以这些值写成同一条选择器列表，改一处两边同时生效。

配色不引主题包（自带 `background` 与固定色值，深色模式得再写一套覆盖），
而是在 `tokens.css` 里给 hljs 类名定义变量，深浅两套。

### 5. 顺带修掉两个没人发现的 bug

- **非 Markdown 文件改完不落盘**：`TextViewer` 早就 emit `update:content`，
  但 `FileViewer` 从没监听，关掉标签就白改了。补 `useViewerSave`（读版本 → 标记脏 →
  冲突检测 → 写盘）与 `Cmd+S`。
- **`ipc.ts` 撞 400 行上限**：UI-03 加两条通道后就超了，vault.* 全部搬到
  `vault-contracts.ts`（UI-03 已做，此处记录）。

### 6. 顶栏清空，侧栏开关改左下角悬浮

顶栏不放任何按钮：左上角被 macOS 红黄绿压着，右上角的设置与侧栏底部的「更多」
重复。侧栏筹起时，左下角浮出一个 30px 方形按钮（`bottom: 38px`，避开编辑器
状态栏那一条）。

代价：侧栏收起后，唯一能打开的入口是那个悬浮按钮。可以接受——它正好出现在
侧栏本该出现的位置。

## 后果

- 顶栏变成纯拖拽条，背景改 `--zz-bg-surface`（原与标签栏同为 canvas，两条窄条
  连成一整块，看不出哪里是窗口栏）。
- 新增 12 个 `--zz-file-*` 与 8 个 `--zz-code-*` token，深浅各一套。
- `EditorStatusBar` 的模式文案中文化：`WYSIWYG` → 所见即所得、`MD` → 源码，
  并补 `title` 说明。`ui-shell.mjs` 的选择器同步更新。
- 三个组件（AppShell / NoteEditor / FileTreeNode）超 300 行，样式改用
  `<style scoped src="../styles/xxx.css">` 外置——**保留 scoped 语义**，
  比「加命名空间前缀改类名」的改动面小得多（后者要动模板里所有类名）。
- 分栏同步逻辑抽到 `composables/useSplitSync.ts`（NoteEditor 已 288 行，
  而回环/光标这两个细节值得集中写注释）。
- `import-wizard.css` 里两行缺分号的 CSS（`margin: 0 font-size: ...`）顺手修了：
  `check:format` 只检查 ts/json/yaml，CSS 从没进过 Prettier。

## 验证

- `pnpm check` 六步全过（ESLint 436 warnings 为既有基线，0 errors）。
- 新增单测 24 条：`file-types.test.ts`（8）、`assets.test.ts`（10）、
  `ipc-payload.test.ts`（6）。后者用 `structuredClone` 直接验证 Proxy 约束。
- 新增 `tests/e2e/ui04.mjs`（20 条断言），已加入 `test:e2e`，覆盖全部八项反馈
  + 保存后图片引用完好 + 代码文件能保存。
- 全仓 1543 测试通过；E2E 十套全过。

## 未做

- 图片缩放（`![alt](src|300)`）没有可视化拖拽手柄，只能手改 Markdown。
- 代码块没有行号与折叠。
- `TextViewer` 的高亮语言按扩展名猜，文件内 `#!/usr/bin/env python` 这类
  shebang 不参与判断。
