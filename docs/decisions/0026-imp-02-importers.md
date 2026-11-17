# 0026 IMP-02 各来源导入器

- 日期：2026-11-15
- 状态：已接受
- 相关：手册 06「导入来源」

## 背景

IMP-01 交付了框架与 `markdown` 参考实现。本卡补齐手册列的前四个免费导入器：`markdown`（已合并进 `obsidian` 变体）、`obsidian`、`html`、`docx`、`pdf`。

## 决策

### 1. HTML → Markdown 自写，不引 turndown

除了依赖白名单（`importers` 只能依赖 `core`/`shared`）之外，更实际的理由是**输出风格**：turndown 默认把 `<br>` 转成两个空格、把嵌套列表缩进写成 3 空格，与本项目 ED-01 保真管线的预期不一致——配置它要达到可用状态需要写一大坨 `rules`，不如自己写。

实现走「两遍」：

1. `html-parse.ts`：字符串 → 树（手写 tokenizer，因为 `DOMParser` 只在浏览器有，而导入在主进程跑）；
2. `html-markdown.ts`：树 → Markdown。

不直接正则替换，是因为三类情况正则一碰就错：嵌套（`<ul><li><p>`）、属性值里的 `>`、注释。

只处理笔记场景真正会遇到的标签。**未知标签保留其文字内容**，绝不静默丢内容。

### 2. 不做 Readability 正文提取

手册提到「用 Readability 提取正文（可选）」。本卡不做。

理由：Readability 要判断「哪块是正文」，误判时用户会丢内容，而且丢得**没有痕迹**（导进来的笔记看起来完整，只是少了一半）。保留整页正文（含导航、页脚），用户导入后自己删——**宁可多给不可少给**。

### 3. docx 直接序列化段落，不走 docx → HTML → Markdown

手册建议「mammoth 先转 HTML，再转 Markdown」。本卡直接从 `extractDocx` 的段落生成 Markdown，理由：

- 两次有损转换（docx → HTML → md）比一次（docx → md）多一层信息损失；
- mammoth 在依赖白名单外；
- 我们只需要「标题 / 段落 / 列表」三件事，中间不产生任何可丢失的结构。

标题映射：`heading: 1` → `#`，`0` → 普通段落。列表项统一 `-`（不还原有序编号：docx 的编号在 `numbering.xml` 里，解析它要为「续号、多级」写不少代码，而 `-` 在阅读时不损失信息）。

### 4. PDF 只做「原件入库 + 占位笔记」

手册给了两种方式，本卡交付方式①（作为附件入库）并明确方式②的边界。

PDF 文字抽取需要解析内容流（字体编码、ToUnicode CMap、坐标重排），是 `pdf.js` 级别的工作量（37MB）。而笔记场景里 PDF 更多是「原件留档」而不是「要编辑的正文」。

占位笔记的作用是让 PDF 在**文件树与搜索里有存在感**——否则用户在搜索里找不到自己刚导入的 PDF，会以为导入失败。

占位笔记的内容是给终端用户看的自然语言说明（原件在哪、为什么没有正文、怎么绕过），不是技术描述。

### 5. `obsidian` 是独立导入器，不是 `markdown` 的开关

用户在向导里选的是「我要导哪个来源」。Obsidian 库有可识别的特征（`.obsidian/` 目录），单独列出来比「选 markdown 然后勾一个复选框」更符合直觉。

附件目录只支持绝对形式（`/附件`）：Obsidian 的 `attachmentFolderPath` 允许相对形式（相对当前笔记），但批量导入时「当前笔记」不唯一，猜错位置比不收更糟——相对形式退回「不收附件，引用按原样保留」。

### 6. 引擎加 `transformNote` 钩子，而不是让每个导入器重写一遍流程

`writeItem` 原来直接「读文本 → 写」。加 `transformNote` 后变成「读文本 → 转换 → 写」，各导入器的转换逻辑（html → md、docx → md、pdf 占位）通过这个钩子注入，冲突处理、进度、取消、报告全都不用重写。

`pdfImporter` 是唯一「特殊用法」：它不读 `raw`，而是直接在钩子里生成占位内容——因为 PDF 是二进制，`readText` 读出来是乱码。

### 7. OOXML 解析下沉到 `core`

IMP-02 的 docx 导入器需要 `extractDocx`，但 `importers` 不能依赖 `preview`（依赖方向规则）。而同一个解析还有第三个调用方：索引的 `extractText`（让 docx/xlsx/pptx 可检索，ADR 0025 的遗留）。

三处都要用同一份实现，`core` 是它们共同的上游。因此 `unzip.ts` → `core/src/ooxml-zip.ts`、`ooxml.ts` → `core/src/ooxml.ts`，`preview` 改为从 `core` 重新导出（对外 API 不变），并把 `preview` 的依赖规则放宽为 `['core', 'shared']`。

顺带解决了 ADR 0025 记的「`extractText` 接不进索引」——现在 `index` 可以从 `core` 拿到抽取能力。

## 验证

- 单测：`packages/importers/tests/` 共 **110 个**（新增 html-convert 28 + importers 24 + registry 6）
  - `html-convert.test.ts`：tokenizer（嵌套/自闭合/属性含 `>`/注释/script 丢弃）、实体解码、9 类块的转换、表格转义、代码块围栏升级、任务列表
  - `importers.test.ts`：htmlImporter（`_files` 资源识别、无资源警告、无 HTML 报错、run 转 Markdown）、docxImporter（scan 目标路径、run 转换）、pdfImporter（双条目、占位内容）、obsidian（配置读取/损坏降级/附件目录规范化/目录结构保留）
  - `registry.test.ts`：注册/取用/列举/重复报错/内置五个注册
- `packages/core/tests/ooxml-edge.test.ts`：加密条目、不支持的压缩方法、中央目录签名损坏、本地头签名损坏、缺 rels 降级、越界下标
- E2E：`apps/desktop/tests/e2e/import.mjs`
  - 5 个导入器全部注册
  - HTML 导入：`# 大标题`、`**粗体**`、`[链接](https://a.com)`、`- 甲`、`![图](p.png)`、`imported: html@` frontmatter、`_files` 图片复制到 `附件/`
  - docx 导入：`# 合同标题`、正文保留
- 全仓：`pnpm test` **54 文件 683 测试**；覆盖率 91.62/80.75/93.59/94.41；`pnpm check` 六步全绿。

## 修掉的真 bug

**主进程绕过 `importer.run`**：`import-service.ts` 的 `collectReport` 直接调 `executeImport`，导致各导入器在 `run` 里包的转换层从未执行。结果是「HTML 原文被当成 Markdown 写进笔记」——单元测试全过（它们直接调 `importer.run`），只有 E2E 才能发现。

教训：**框架里「两条路径都能到同一个地方」是最危险的**。`run` 存在两种实现（导入器包装 vs 直接调引擎）时，调用方选了其中一条，另一条的测试就永远测不到。

## 遗留

- **`extractText` 仍未接进索引**：能力已就位（`core` 有 `extractByExtension`），但 `indexer.indexOne` 还没按扩展名分派。这需要改 IDX-01 的索引逻辑，单开一张卡更清楚。
- **PDF 无文字抽取**：见决策 4。
- **docx 不保留样式与有序编号**：见决策 3。
- **HTML 不做正文提取**：见决策 2。
- **`_files` 之外的图片不收**：网页另存为的约定是 `xxx_files/`，但有些工具用别的目录名。当前会给出警告（「没有找到 _files 资源目录」）。
- **PDF 占位笔记与原件同名**：`a.pdf` 与 `a.md` 同目录共存。若用户已有同名 `a.md`，冲突策略会把它改成 `a (1).md`——但这可能不是用户想要的结果。
