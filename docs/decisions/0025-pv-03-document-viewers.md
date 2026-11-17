# 0025 PV-03 PDF 与 Office 查看器

- 日期：2026-11-15
- 状态：已接受
- 相关：手册 05「HTML 安全预览」之外的支持矩阵

## 背景

手册 05 给的建议是：PDF 用 `pdf.js`，Word 用 `docx-preview`（或 `@vue-office/docx`），Excel 用 SheetJS，PPT 用 `@vue-office/pptx`。

本卡**一个都没引**，全部自研或复用平台能力。理由如下。

## 决策

### 1. PDF 交给 Chromium 内置查看器，不引 pdfjs-dist

Electron 的 Chromium 自带完整 PDF 查看器：滚动、缩放、页码跳转、**文本搜索、文字选择复制**全都有，性能比 pdf.js 好，且不改样式。

`pdfjs-dist` 解包 **37MB**（worker、CMap、标准字体）。为一个「打开看」的场景引 37MB，还要自己搭 worker 与字体路径，收益为负。

代价：
- **工具栏是 Chromium 的**，不可定制（我们要的效果它都提供了，所以不算问题）；
- 缩略图侧栏依赖它自带实现（`#navpanes=1` 打开）。

用 `<embed type="application/pdf">` 而不是 `<iframe>`：容器高度变化时 iframe 偶尔留白。

### 2. docx/xlsx/pptx 自研解析，不引 mammoth/SheetJS

这三个格式都是 **zip + XML**，而正文抽取只需要很小一部分规范：

| 格式 | 需要读的 | 不需要 |
|---|---|---|
| docx | `word/document.xml` 的 `w:p` / `w:t` / `w:pStyle` / `w:numPr` | 样式表、编号定义、页眉页脚、批注 |
| xlsx | `workbook.xml` + `rels` + `sharedStrings.xml` + `sheetN.xml` | 公式引擎、样式、图表、透视表 |
| pptx | `ppt/slides/slideN.xml` 的 `a:t` | 主题、形状几何、动画、母版 |

引入这些库的代价：`mammoth` 带 HTML 转换管线，`SheetJS` 带完整公式引擎，`docx-preview` 需要 DOM。而我们只需要**文字**（读者在笔记库里翻一份合同，关心的是「写了什么」，不是「字体是不是宋体」）。

zip 读取端自己写（`packages/preview/src/unzip.ts`，约 150 行）：找中央目录 → 逐条读本地头 → `node:zlib` 的 `inflateRawSync`。与 EXP-01 的 `buildZip`（只写 store）互补。

### 3. PPT 选择「列文字」而不是「模拟版式」

手册说「@vue-office/pptx；效果不好时提示用系统应用打开」。本卡直接走第二种。

理由：pptx 的视觉全靠形状、主题、动画，抽出来重绘必然「像但不是」。而「清楚地列出每页有什么文字」对「翻一下这份 deck 讲了什么」这个真实场景更好用。要看版式请用系统应用打开。

### 4. 不依赖 DOM，解析代码放 `packages/preview`

`unzip.ts` 与 `ooxml.ts` 都是纯函数：输入字节，输出结构。不碰 DOM，因此：

- 可以在 Node 里单测（27 个用例，含 deflate 解压与稀疏表）；
- 将来索引（IDX-01 的 `extractText`）可以直接复用，不必经过 renderer。

主进程只负责「读字节 → 调解析 → 返回结构」（`doc-service.ts`）。

### 5. `paragraphs` / `sheets` / `slides` 平铺在顶层

E2E 抓到的 bug：docx 的 `paragraphs` 一开始藏在 `document` 里，而 `readDoc` 按顶层字段判断文档类型，导致结构化载荷丢失、界面只显示纯文本。

改成平铺（`document` 字段也保留，供需要 warnings 的调用方用）。

### 6. 测试用现场构造的包，不用二进制 fixture

二进制 fixture 在 review 时看不出内容，改一个字都要重新生成。而 store 模式的 zip 写入器只有 30 行（xlsx/pptx 的 deflate 分支用单独的 `pack()` 覆盖）。

`ooxml.test.ts` 里**自带** zip 写入器而不是复用 `@zznote/exporters`：依赖方向规则里 `preview` 只依赖 `shared`，测试也不能例外——否则守卫就形同虚设。

## 验证

- 单测：`packages/preview/tests/ooxml.test.ts` **27 个**
  - `unzip`：store / deflate / 目录条目 / 非法 zip / 大小写不敏感查找 / 前缀过滤
  - `parseDocxXml`：标题层级、多 run 合并、列表识别、空段落跳过、表格文字、无段落警告
  - `columnToIndex`：A / Z / AA / AB
  - `parseSheetXml`：共享字符串、数字与内联字符串、**稀疏表补空列**、全空行跳过
  - `extractXlsx`：多工作表、无 sharedStrings、缺 workbook.xml
  - `extractPptx`：**按数字排序**（`slide10` 不能排在 `slide2` 前）、无幻灯片
- E2E：`apps/desktop/tests/e2e/documents.mjs`
  - 现场造 docx/xlsx/pptx 写进笔记库
  - `vault.readDoc` 解析：docx 标题层级为 1、xlsx 读出 `[['单价','100']]`、pptx 读出两行
  - 界面：xlsx 渲染成表格、docx 显示正文、pptx 显示幻灯片文字
- 全仓：`pnpm test` **50 文件 605 测试**；`pnpm check` 六步全绿。

## 遗留

- **`extractText` 还没有接进索引**。本卡交付了抽取能力（`extractByExtension`）与 IPC，但 IDX-01 的 `indexer` 只处理 Markdown/文本。接法是在 `indexer.indexOne` 里按扩展名调 `extractByExtension`，需要 `@zznote/index` 依赖 `@zznote/preview`——依赖方向规则目前不允许（`index` 只依赖 `core`/`shared`）。建议单开一张卡，把「文档文本抽取」下沉到 `core` 或放宽 `index` 的依赖。
- **xlsx 只显示值不显示公式**；**docx 不还原样式**（字体、颜色、表格边框）；**pptx 只列文字**。这些都是有意的取舍，见决策 2/3。
- **大文件**：xlsx 超过 500 行只渲染前 500 行；docx/pptx 没有上限（通常不会太大）。
- **`unzip` 不支持 zip64**：>4GB 或 >65535 条目的文档会失败。Office 文件几乎不会到那个量级。
- **加密文档**（带密码的 docx/xlsx）会跳过所有条目并给警告，界面上表现为「没有内容」。
