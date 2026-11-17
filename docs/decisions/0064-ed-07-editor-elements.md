# 0064 ED-07 编辑器元素补全：schema 与映射层对齐，公式/脚注/折叠/表格/任务列表/图片缩放

- 状态：已接受
- 日期：2026-11-16
- 关联：ED-07，ED-01（ADR 0013）、ED-03（ADR 0019）、ED-04（ADR 0018）、手册 03、04

## 背景

用户反馈：「内容里 markdown 插入的所有元素都不行：行内公式、公式、脚注、折叠等，图片不能缩放。」

复现后发现问题不只是显示，而是**两层之间没有对齐**：

- 映射层（`mapping.ts`）产出 `table`、`tableHeader`、`taskList`、`taskItem` 等节点，但编辑器 schema 里没有对应扩展。
- ED-04 的 ADR 在「遗留」里写过「表格扩展没装」，但没人评估后果。

实测后果（真实 Electron，非推断）：

| 笔记内容 | 现象 |
|---|---|
| 含 GFM 表格 / 任务列表 | Tiptap 判整篇内容无效，**编辑器空白**；敲一个字保存，磁盘上原文被替换成那一个字 |
| 行内/块级公式、脚注、`> [!tip]-` | 显示成源码文本（`$E=mc^2$`、`[^1]`），保存时 `[` 被转义成 `\[` |
| 斜杠菜单 `/footnote`、`/mermaid` | 插入的是纯文本；保存后围栏被转义坏 |
| 图片 | 无缩放手柄；节点是块级，而映射层产出 `paragraph > image`，两者不一致 |
| 在文档中间插入任何新块 | 保存后新块出现在**文件末尾**（`save()` 把所有新增块当 `appended`） |

## 决定

### 1. 守卫：映射结果必须符合 schema

`tests/schema-valid.test.ts` 把全部 60 个 fixture 与一批常见元素映射后，用真实扩展清单生成的 schema 逐一 `check()`。
这类缺口以前没有任何测试能发现，因为映射层与 schema 从未被放在一起比较。

### 2. 补扩展

- **表格**：`@tiptap/extension-table` 3.34.0（MIT）。单元格内容限制为单个段落（`content: 'paragraph'`）。
  官方默认 `block+`，但 GFM 单元格放不下块级内容，默认规则会让用户在格子里插入任务列表后保存即丢。
- **任务列表**：`@tiptap/extension-list` 的 `TaskList` / `TaskItem`（允许嵌套）。
- **脚注**：Tiptap 没有官方扩展（`@tiptap/extension-footnotes` 在 npm 上 404），自写 `footnoteRef`（行内原子）与 `footnoteDef`（块），标签保持原文大小写。
- **图片缩放**：用官方 `Image` 的 `resize` 选项（四角手柄，锁定宽高比，最小 48px），松手后宽度写入 `width`，保存为 `![alt](路径|宽度)`。同时图片改为**行内节点**，与 Markdown 语义（图片在段落里）一致。

### 3. 折叠块 ↔ Obsidian 提示块

文件里是 `> [!tip]- 标题`（手册 03），编辑器里是 `details`。只有带 `-` / `+` 的才转折叠块，`> [!note] 标题` 仍是引用，不凭空多出折叠能力。

`calloutType`（note/tip/warning…）与 `fold`（`-`/`+`）**放在 `detailsSummary` 上，不放 `details` 上**。
`details` 的展开按钮用 `setNodeMarkup(pos, undefined, { open })` 切换，该调用把节点上未列出的属性重置为默认值：
放在 `details` 上，点一下展开就会把 `[!warning]+` 改成 `[!note]-`。
`open` 是纯视图状态，序列化不看它，所以点开看一眼不会把笔记标成未保存（E2E 守）。

### 4. 公式：`remark-math`，且序列化端不用它的默认转义规则

解析端挂 `remark-math`。序列化端只取 `mathToMarkdown().handlers`，**不**用它默认的 `unsafe` 规则：
默认规则会把正文里每一个孤立的 `$` 转义成 `\$`（「价格 $5」变「价格 \$5」），用户没动过的文字被悄悄改写。
改成只在后面还跟着另一个 `$`（即「会被误认成公式」）时才转义。实测见下。

### 5. 新增块按位置落盘

`serializeDocument` 新增 `inserted: { after, markdown }[]`。`EditorSession.replaceDoc` 按编辑器里的顺序排列追踪表，
`save()` 记下每个新增块前面最近的保留原文块。`-1` 表示正文开头，有 frontmatter 时落在 frontmatter 之后。
`appended` 保留，行为不变。顺带的差异：插在最后时，文件结尾的换行保持原样（旧路径会吞掉它）。

### 6. 提示块转义还原

remark-stringify 会把行首 `[!tip]` 转义成 `\[!tip]`，提示块语法就坏了。`stringifyNode` / `stringifyMarkdown` 之后只还原引用块行首的这一种形态。

### 7. 公式编辑

`MathEditor.vue`：点公式弹出面板，LaTeX 输入框 + KaTeX 实时预览。Enter 确认（块级用 Cmd/Ctrl+Enter），Esc 取消，清空等于删除。
KaTeX 以 `throwOnError: true` 预览，出错显示提示而不是白屏；`trust` 保持默认 `false`，`\href` 等命令不生效。

### 8. 斜杠命令改走扩展命令

`/footnote` → `insertFootnote`；`/mermaid` → 插入 `language=mermaid` 的 `codeBlock`；新增 `/table`、`/todo`。
emoji 数据抽到 `emoji-data.ts`，反向映射据此把 emoji 节点还原成 Unicode 字符（原先会丢）。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 让映射层别产出表格/任务列表，退化成段落文本 | 回退到「只读展示」，且已有 `eval/markdown-fixtures` 的往返守卫；手册 04 明确要求表格增删行列 |
| 用 `@tiptap/markdown` 整篇序列化 | ADR 0006 已否决：会让未编辑块格式漂移 |
| 把 `calloutType`/`fold` 放 `details` 节点 | 展开按钮会重置它们（见决定 3） |
| 直接 `.use(remarkMath)` 序列化 | 孤立 `$` 被转义，改写用户没动的文字（见决定 4） |
| 公式原地编辑 | 公式节点是 atom，内部无可编辑文本，要自写一整套光标逻辑；弹面板是 Typora/Notion 通行做法 |
| 保留块级图片 | 与 Markdown 语义不符，映射层本来产出的就是 `paragraph > image` |

## 证据

- 复现与验收：`apps/desktop/tests/e2e/ed07.mjs`（真实 Electron，38 项断言）。
- 单测：`packages/editor/tests/schema-valid.test.ts`（fixture 全量 + 常见元素）、`elements.test.ts`（34 条，含往返、插入位置、转义、callout 解析）。
- 变异验证：把新增块临时改回「一律追加到末尾」，`elements.test.ts` 5 条按预期失败，还原后全过。
- 新增依赖（许可证以安装后的 `package.json` 为准）：

| 包 | 版本 | 许可证 | 最近发布 |
|---|---|---|---|
| `@tiptap/extension-table` | 3.34.0 | MIT | 2026-11-13 |
| `@tiptap/extension-list` | 3.34.0 | MIT | 2026-11-13 |
| `remark-math` | 6.0.0 | MIT | 2023-11-20 |
| `mdast-util-math` | 3.0.0 | MIT | 2023-07-16 |

`remark-math` 系列最近一次发布在 2023 年，**不满足规则 16「最近一年还在维护」的字面要求**。判断依据：
仓库 2026-11-13 仍有 issue 更新、2025-02 有提交；周下载量约 1300 万；它是 unified 生态里公式解析的事实标准，
替代方案（自写 micromark 扩展）维护成本更高。**这一条需要人确认**，见「遗留」。

## 影响

- 手册 03、04 已更新（折叠块写法、脚注、表格单元格限制、图片缩放）。
- 新增 `|宽度` 的写出路径已被导出器（`exporters/src/html.ts`、`docx-inline.ts`）按相同语法读取，无需改动。
- `remark-math` 通过 `micromark-extension-math` 间接拉入 **katex 0.16.47**，与编辑器直接依赖的 0.18.10 并存。
  已核对：renderer 产物里只有一份 KaTeX 引擎（`version: 0.18.10`），0.16 副本只被 `micromark-extension-math/lib/html.js`
  （HTML 渲染入口）引用，本仓库不调用，构建时被摇树丢弃。0.16 带 GHSA-238p-pmpm-9mq7（低危，原型污染绕过 trust），
  因未打进产物、也不渲染，不构成暴露面，但 `pnpm audit` 仍可能报它。

## 遗留

- **Mermaid 仍无实时预览**（落盘的 ```` ```mermaid ```` 围栏是对的）。需要 `mermaid` 包（MIT，约 +400KB），单独一张卡。
- **提示块的非折叠形态**（`> [!note] 标题`）仍显示为普通引用；真正的 callout 样式需自写节点。
- **图片对齐（左/中/右）与说明文字**手册 04 有要求，本卡只做缩放。
- **表格增删行列的界面**：Tab 跳格与末格自动加行可用，没有行列菜单。
- 单元格内的换行（`<br>`）与多段落会合并成一行，这是 GFM 的限制。
- 需要人确认：`remark-math` 的维护状态是否可接受（见证据）。
