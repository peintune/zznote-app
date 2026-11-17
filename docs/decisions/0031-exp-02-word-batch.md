# 0031 EXP-02 导出 Word 与批量导出

- 日期：2026-11-15
- 状态：已接受
- 相关：EXP-02、手册 06「导出」、ADR 0024（EXP-01）、ADR 0025（PV-03 自研 OOXML 解析）

## 背景

手册 06 的导出表里还有两行没做：**Word**（Pro）与**批量导出**（Pro）。旧版的「导出 Word」是坏的（`kepler_web/src/views/note/Editor.vue:255` 调用了没 import 的 `htmlDocx`，点了必崩），所以没有可复用的实现。

本卡自写 OOXML 生成器，并把批量导出做成独立通道。

## 决策

### 1. 不引 `docx` 库，自写 WordprocessingML

与 EXP-01 手写 zip（ADR 0024）、PV-03 自研 OOXML **解析**（ADR 0025）同一个脉络：

- 我们要生成的东西很少：段落、标题（`Heading1`…`Heading4`）、粗体/斜体/删除线/行内代码、列表、引用、代码块、表格、图片、链接；
- `.docx` 就是一个 zip + `word/document.xml`（WordprocessingML），**生成端比解析端简单得多**——不需要处理 Word 的历史包袱（`w:compat`、样式继承、分节、域代码），只要 Word 能打开且结构正确；
- `docx` 库带 40+ 传递依赖，而本仓的 `workspace.test.ts` 要求每个外部依赖都在 ADR 里论证过。为「写五个 XML 文件」引入这些不划算。

**一个取舍要说清楚**：不生成 `numbering.xml`，列表用「缩进 + `•` / `1.` 字面量」。真正的编号列表需要 `word/numbering.xml` + `abstractNum`/`num` 定义 + 每个段落 `numPr` 引用，代码量翻倍，而视觉结果几乎一致（本项目导出的 Word 主要用途是「给别人看 / 贴进报告」，不是「继续在 Word 里维护多级编号」）。这是**能力降级**，记在遗留里。

### 2. 模块拆分：不是为了好看，是因为循环依赖

`docx.ts` 一开始从 `engine.ts` 取 `parseForExport`。加上 Word 分支后，`engine.ts` 又要 import `exportWord`——**循环依赖**，dependency-cruiser 直接拦下。修法是把中立的部件提出来：

| 文件 | 职责 | 为什么必须独立 |
|---|---|---|
| `parse.ts` | Markdown → mdast | `engine` 与 `docx` 都要用它，放任何一个里都会反向依赖 |
| `types.ts` | `ExportRequest` / `ExportResult` 等 | 同上（`docx-export` 要引用类型，`engine` 要引用函数） |
| `docx-escape.ts` | XML 转义 | `docx` 与 `docx-inline` 都要用它 |
| `docx-package.ts` | 五个 OOXML 容器文件 | 与「mdast → 文字」是两件事，且会把 `docx.ts` 顶到 400 行 |
| `docx-inline.ts` | 行内 run（样式、图片、链接、代码） | 块级与行内是两层，混在一起超行数上限 |
| `docx-export.ts` | `exportWord` 入口 | 让 `engine` 只留 zip/html 两条路 |

这个拆分有个副作用值得记：`escapeXml` 被搬到独立文件后，测试里的 import 路径变了——说明**测试确实在引用内部实现**（`docx.test.ts` 直接测 `contentTypes`/`rootRels`）。这是有意的：这些函数一旦写错，Word 会报「文件已损坏」而不给任何线索，值得单独钉住。

### 3. 图片：内联进 `media/`，缺附件降级成文字

- 每张图按出现顺序编号成 `word/media/image1.png`，`document.xml` 用 `r:embed="rId100+"` 引用，关系表 `word/_rels/document.xml.rels` 里登记；
- **同一张图出现多次只存一份**（`seen` 表按 `url` 去重）：一篇笔记里同一张图既做封面又在正文引用是常见的；
- **拿不到字节时降级成 `[图片：说明]` 并记警告**，不静默丢图——静默丢会让用户以为图片坏了，而实际上只是没传附件；
- 尺寸用固定 6 英寸宽 × 4:3 估高，**不解码图片拿真实宽高**（那要引图像库）。Word 自己会保持比例。

### 4. 批量导出：独立通道，不塞进 `export.run`

`export.run` 返回**一个**文件（base64 或保存路径），语义是「导出当前这篇」。批量必然产出多个文件，只能落到一个目录。做成新通道 `export.batch` 而不是给它加参数：

- 返回结构完全不同（`wrote[]` + `failed[]` + `cancelled`）；
- 落盘位置从「文件」变成「目录」，UI 也要从 `pickSavePath` 换成 `pickDirectory`；
- 单篇失败要能单独报告，而不是整批抛错。

**单篇失败不中断整批**：批量导出的价值是「一次处理几十篇」，因为第 3 篇的图片坏了就放弃剩下 27 篇，用户还得自己找是哪篇。

### 5. 同名文件去重必须查磁盘

第一版 `uniquePath` 只用「本次批量内已占用」的 `Set` 判断：

```ts
while (taken.has(candidate)) { candidate = 甲 (n).docx; }
```

E2E 立刻抓到：第二次对同一目录批量导出时，`taken` 是空的，于是**直接覆盖**上一次的 `甲.docx`，而报告写着「全部成功」。这是最糟的一类 bug——用户以为文件都在，实际少了一半。

修法是同时查磁盘：`while (taken.has(candidate) || await exists(candidate))`。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 引 `docx` npm 包 | 40+ 传递依赖，且我们只需生成 5 个 XML；本仓要求每个依赖都写 ADR |
| 走「Markdown → HTML → Word」再交给 Word 转换 | 需要装 Word 或 LibreOffice，跨平台不可控 |
| 生成真正的 `numbering.xml` 多级编号 | 代码量翻倍，视觉收益极小；当前用缩进 + 字面量 marker |
| 多篇笔记塞进一个 .docx | 章节层级会混乱；「一篇笔记 = 一个文档」更符合直觉 |
| 批量导出复用 `export.run` 循环 + renderer 触发下载 | 每次都要弹保存框，几十篇要点几十次 |
| 同名文件直接覆盖 | E2E 抓到会静默丢用户的导出产物 |

## 证据

- 单测 `packages/exporters/tests/docx.test.ts`（26 条）：
  - **包结构**：五个必需部件齐全、`document.xml` 合法闭合、标题映射 `Heading1..4`（五级钳到 Heading4）、代码块等宽样式、frontmatter 不进正文、列表缩进 + marker、有序列表编号与 start、表格 `w:tbl`、链接保留文字 + URL；
  - **图片**：内联进 `media/` 且关系表 `Id` 对得上、同图只存一份、带 `|宽度` 后缀能查到附件、缺附件降级成文字并警告；
  - **转义**：`& < > " '` 全转义、正文里的 `<`/`&&`/`>` 不破坏 XML、空文档产出可打开的最小包、行内代码等宽、删除线 `w:strike`、分割线下边框；
  - **包结构样板**：`contentTypes` 登记图片扩展名、`rootRels` 指向 document、`documentRels` 带样式与图片、`stylesXml` 有 CodeBlock；
  - **zip 兼容**：自己写的 zip 能被自己写的读取器解回（`tests/zip-reader.ts`，80 行中央目录遍历）。
- **单测抓到 1 个真实 bug**：列表/引用的缩进用 `xml.replace('<w:pPr>', ...)` 注入，而绝大多数段落**没有** `pPr`，替换不会命中——整个列表和引用会静默平铺。修法是在 `<w:p>` 后直接插入，不依赖原来有没有 `pPr`。
- E2E `apps/desktop/tests/e2e/export.mjs`：真实 Electron →
  - 单篇 docx 落盘且**是合法 zip**、五个必需部件齐全；
  - 带图笔记导出后 `word/media/` 有部件；
  - 批量三篇 → 三个 docx，`failed` 为空；
  - 再批量一次同名 → 写成 `甲 (n).docx`，**原文件保留**；
  - 批量里混一篇不存在的笔记 → 其余照常写出、失败项单独报告、整批不报错。
  已加入 `pnpm test:e2e`。
- 全仓：`vitest run` 66 文件 896 测试（891 通过；`tests/package-security.test.mjs` 5 条因当前沙箱不能写 asar 而失败，改动前同样失败）；`node scripts/check.mjs` 六步全过。

## 影响

- 手册 06「导出」表需要补：Word 自写 OOXML（不引 `docx` 库）、列表无 `numbering.xml` 的能力降级、图片固定尺寸、批量导出是独立通道且同名加序号。
- 新增 1 个 IPC 通道 `export.batch`（契约在 `packages/shared/src/import-contracts.ts`）；`export.run` 的 `format` 增加 `docx`。
- `packages/exporters` 的模块拆分：`parse.ts` / `types.ts` / `docx.ts` / `docx-inline.ts` / `docx-escape.ts` / `docx-package.ts` / `docx-export.ts`。`engine.ts` 的职责收窄为「zip 与 HTML 两条路 + 共用策略」。
- 渲染层 `ExportDialog.vue` 增加 Word 选项与「多篇走批量通道」分支（选目录而非文件）。
- 遗留：**列表没有 Word 原生编号**（缩进 + 字面量 marker）；Word 不生成目录（TOC 域）；表格不支持合并单元格；链接是「文字 + 括号 URL」而非真正的 `w:hyperlink`（那要额外的 rels 条目，收益小）；批量导出不支持取消（逐篇异步，没有 AbortSignal 穿透）；长图导出仍未做（手册 06 表里的 `capturePage` 那条）。
