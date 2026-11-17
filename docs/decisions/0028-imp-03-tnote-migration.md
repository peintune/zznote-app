# 0028 IMP-03 旧版 `.tnote` 迁移

- 日期：2026-11-15
- 状态：已接受
- 相关：IMP-03、手册 03「旧版 `.tnote` 迁移」、手册 06、ADR 0006（Markdown 保真）、ADR 0026（IMP-02）

## 背景

旧版（`../kepler_web` + `../tailingai_desktop-test`）的笔记是 `.tnote`：`TiptapEditor.vue:2103` 把 `editor.getJSON()` 直接 `JSON.stringify` 交给 `updateFile` IPC，`main.js:336` 原样 `fs.writeFile`。所以它是**一份裸的 ProseMirror 文档 JSON**，没有版本号、没有包装、也没有 Markdown 的任何痕迹。

手册 03 给的方案是：「读取 Tiptap JSON → 用 `packages/editor` 的 schema 生成 ProseMirror 文档（headless）→ 序列化成 Markdown」。这个方案在新仓库里**跑不通**，有两个硬障碍。

## 决策

### 1. 不走 ProseMirror headless，写保守的单向渲染器

手册的方案要求旧文档能装进**新**编辑器的 schema。实测装不进去：

| 旧节点 | 新 schema 里有吗 | 后果 |
|---|---|---|
| `applicationFileComponent`（附件卡片） | 无 | ProseMirror `Node.fromJSON` 抛错，或按 `schema.nodeFromJSON` 的宽容模式**静默丢节点** |
| `draggableItem`（最外层拖拽包裹） | 无 | 整篇文档的顶层节点全被丢 |
| `details` / `detailsSummary` / `detailsContent` | 名字相同但**属性不同**（旧版是 Pro 的 `@tiptap-pro/extension-details@2.x`，新版是官方 `@tiptap/extension-details@3.34.0`） | `persist`/`open` 语义不一致，摘要层级被重排 |
| `blockMath` / `inlineMath`（Pro mathematics 2.x） | 新版是 `@tiptap/extension-mathematics@3.34.0`，节点名 `blockMath`/`inlineMath` 相同但 attrs 名从 `latex` 变过 | attrs 丢失 → 公式变空 |
| `AISuggestionInline`（旧版自定义） | 无 | 丢节点 |
| `Hyperlink`（`@docs.plus` 插件，节点而非 mark） | 无 | 丢链接 |

「静默丢内容」是这条路线最不可接受的地方：迁移是一次性操作，用户不会逐篇核对，丢了就是永久丢失。

第二个障碍是依赖方向：`importers` 的允许依赖是 `core` + `shared`（`.dependency-cruiser.mjs`），不能依赖 `editor`。而让 `editor` 反向被依赖、或把 Tiptap 运行时塞进 `importers`，都会破坏「`importers` 能在纯 Node 环境跑」这条约束（MCP 进程与评测脚本要复用它）。

所以实现放在 `packages/importers/src/tnote/`，是一个**保守的单向渲染器**：

- 认得的节点 → 按语义转 Markdown（见下表）；
- 不认得的节点 → **递归摊平内容**，把文字保住，记一条「节点类型级」的警告；
- 绝不因为一个陌生节点放弃整篇笔记。

### 2. 节点映射表

| 旧节点 | Markdown |
|---|---|
| `paragraph` / `heading` | 段落 / `#`…`######`（level 钳到 1–6） |
| `blockquote` | `> ` 逐行 |
| `bulletList` / `orderedList` | `- ` / `1. `，嵌套缩进 2 空格，`orderedList.start` 生效 |
| `taskList` / `taskItem` | `- [ ]` / `- [x]` |
| `codeBlock` | 围栏；内容里有 ``` 时自动加长；保留 `language` |
| `horizontalRule` | `---` |
| `image` | `![alt](src)`；`width` 只接受像素数字（保留 `\|300`），**百分比丢弃** |
| `blockMath` / `mathBlock` | `$$\n…\n$$` |
| `inlineMath` | `$…$` |
| `table` / `tableRow` / `tableCell` | GFM 表格，首行表头，缺列补空 |
| `details` | Obsidian callout `> [!note]- 标题` + 引用内容 |
| `draggableItem` | 摊平（无语义包裹） |
| `applicationFileComponent` | `http(s)` → 链接；`file://` → `📎 名字（大小）` 纯文本 |
| `AISuggestionInline` | `attrs.text` 当正文 |
| `emoji` | `:短码:` |
| marks：`bold`/`italic`/`strike`/`highlight`/`code`/`link`/`sub`/`sup` | `**`/`*`/`~~`/`==`/`` ` ``/`[]()`/`<sub>`/`<sup>` |
| mark：`underline` | **无等价语法**，保留文字、去掉样式（记一次警告） |

两处刻意的取舍：

- **`details` 转 callout 而不是保留 `<details>` HTML**。新编辑器的 Details 扩展不解析 HTML，`<details>` 会作为纯文本显示；而 callout 在新旧两边都能正常渲染。
- **`underline` 不转 `<u>`**。GFM 渲染器（`packages/exporters`）不认 `<u>`，导出的 HTML 会原样漏出标签；丢样式比漏标签更容易被用户接受。

### 3. 图片：四种 `src`，四种处理

旧版 `allowBase64: true` + `file://绝对路径`，导致库里图片的 `src` 有四种形态：

| 形态 | 处理 | 理由 |
|---|---|---|
| `data:image/png;base64,…` | **解码落盘** | 旧版「粘贴图片」走的就是这条（`FileReader.readAsDataURL` → `setImage({src})`）。这些字节是**唯一副本**，不解码就永久丢失 |
| `file:///Users/…/pic.png` | 按**文件名**在源目录里找同名文件 | 旧机器的绝对路径已失效，但旧版把附件和笔记放同目录，同名文件通常还在 |
| `https://…`（OSS 直链） | 下载；失败**保留原链接** | 直链可能还活着 |
| 相对路径 | 按源目录解析后复制 | 用户手工贴的 |

关键取舍：**下载失败不是致命错误**。整篇笔记因为一张图挂掉，用户会以为迁移全失败；保留原始 URL 至少内容还在（图可能打不开，但链接是线索）。所以 `writeAttachment` 抛错 → 该项在报告里标 `failed`，而笔记本身已经写成、正文里留着原 `src`。

`scan` 阶段**只渲染、不解析字节**（手册 06：`scan` 不写盘、也不该做慢操作）。真正的字节解析发生在 `run` 的 `transformNote` 里，并在 `writeAttachment` 里复用缓存（键 = 源笔记路径 + 图片序号）。

### 4. 附件命名：`笔记名-序号-短哈希.ext`

旧库里的图片大量叫 `image.png`（粘贴产物）。按原名落盘会让一篇笔记的几十张图互相覆盖。用 `笔记名-01-75525b0e.png`：

- 序号来自**全文遍历顺序**，`renderTnote` 一次渲染同时产出 Markdown 与图片列表，`assets[i].index` 就是后续改写用的键——两套遍历器迟早会错位，所以只留一套；
- 短哈希取 `src` 的 sha256 前 8 位，保证同一篇笔记重复渲染时名字稳定（幂等）。

### 5. 不移动、不删除源文件

手册 03 写「原文件移到 `.zznote/legacy-backup/`」。本卡**没有实现这一步**：

- 源目录常常在笔记库**之外**（用户从旧电脑拷过来的文件夹），对别人的目录做 `rename` 属于破坏性操作；
- 硬性规则 9「笔记库里的文件属于用户，只写用户明确操作的文件」——迁移的语义是「读旧、写新」，不是「搬走旧的」。

迁移是只读的，`.tnote` 留在原位，要不要清理由用户决定。已记为 STATUS 遗留项。

### 6. 引擎扩展：`writeAttachment` + 异步 `transformNote`

`executeImport` 原本假设「附件 = 源里一个真实文件，`readBinary` 就完了」。`.tnote` 打破了这个假设（图片不是独立文件）。两处最小扩展：

- `ExecuteOptions.writeAttachment?: (item) => Promise<boolean | void>`：允许导入器自己决定附件字节从哪来。返回 `false` = 跳过（不算失败）。
- `transformNote` 的返回值放宽为 `string | null | Promise<string | null>`：迁移过程要读图片字节（解码、复制、下载），都是异步的。同步导入器不受影响（`await` 非 Promise 是空操作）。

`PlanItem` 新增可选字段 `assetIndex`，并在 `shared` 的 `PlanItemSchema` 里同步（IPC 出参校验用 `.strict()`，漏一个字段就会整条通道报错）。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| ProseMirror headless（手册原方案） | 旧节点装不进新 schema，静默丢内容；且需要 `importers → editor` 的依赖，破坏纯 Node 约束 |
| 在 `editor` 包里实现转换器 | `editor` 是 renderer 侧包（Tiptap 运行时要 DOM），迁移却在主进程/纯 Node 跑 |
| 用 `turndown` 走「JSON → HTML → Markdown」 | 旧版自己就是这个方向（`C2` 冲突），两次有损转换；且 turndown 在依赖白名单外 |
| 把 `.tnote` 当二进制原样搬进库里 | 新编辑器打不开 `.tnote`，用户看到一堆文件却读不了，等于没迁移 |
| 迁移并删除源 `.tnote` | 见决策 5 |

## 证据

- `packages/importers/tests/tnote-convert.test.ts`（41 条）：逐类节点断言——标题层级、嵌套列表缩进、任务列表勾选、代码围栏加长、表格补列与竖线转义、callout 折叠块、四类行内标记、行内代码围栏、转义、链接（含带空格 href）、上下标、硬换行、公式、emoji、附件卡片、图片序号与 `width` 语义、三种 JSON 外壳、BOM、坏文件原因。
- `packages/importers/tests/tnote-importer.test.ts`（16 条）：计划条目与路径、`scan` 不下载远程图、坏文件不中断整批、`data:` 落盘字节数、`file://` 按文件名找、下载失败仍写笔记、下载成功改写、空笔记也写文件、附件工具（data URL / 扩展名 / 命名稳定性 / 缺失文件）。
- E2E `apps/desktop/tests/e2e/import.mjs` 第 13d 节：真实 `zz.import.run({importerId:'tnote'})` → 校验磁盘上的 `导入/tnote-test/旧笔记/会议记录.md` 含 `# 周会记录`、`**本周完成**`、`- 甲`、`imported: tnote@`、`![现场照片](附件/会议记录-01-xxxxxxxx.png)`，正文不含 `data:image`，且落盘附件的 base64 与内联的**逐字节一致**。
- 全仓：`vitest run` 57 文件 744 测试（`tests/package-security.test.mjs` 5 条因沙箱文件写入受限失败，与本次改动无关，改动前同样失败）；`node scripts/check.mjs` 六步全过。

**E2E 抓到的一个真实 bug**：第一版渲染 `{"text":"本周完成 ","marks":[{"type":"bold"}]}` 输出 `**本周完成 **`。CommonMark 规定右侧定界符前一字符不能是空白，否则整串退化成字面量——即「粗体消失、星号出现在正文里」。旧文档里带尾空格的带标记节点极常见（Tiptap 把空格切成独立 node 前的过渡态），单测如果只测「`**甲**`」永远不会发现。修法是把首尾空白移到标记外面（`**本周完成** `），并加上「裁完为空则不输出空标记」的保护。

## 影响

- 手册 03「旧版 `.tnote` 迁移」需要修改：`packages/editor` schema → `packages/importers/src/tnote/`；补上四种图片 `src` 的处理表、附件命名规则、以及「不移动源文件」的说明。
- 手册 06 导入来源表里 `tnote` 一行：「见 03 迁移」→ 指向本 ADR。
- `types.ts` 的 `PlanItem` 与 `shared/import-schemas.ts` 的 `PlanItemSchema` 必须同步改（已做）。
- `packages/importers/src/index.ts` 的 `registerBuiltinImporters()` 从 5 个变 6 个，`registry.test.ts` 与 E2E 的注册断言同步更新（已做）。
- 遗留：PDF 式「文字抽取」对 `.tnote` 不适用（它本来就是结构化文本）；`.tnote` 里的 OSS 图片若已下线，只能保留原链接；`underline` 与表格对齐信息不可恢复。
