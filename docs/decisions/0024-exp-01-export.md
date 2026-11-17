# 0024 EXP-01 导出

- 日期：2026-11-15
- 状态：已接受
- 相关：手册 06「导出」

## 背景

手册列了 6 种导出格式。本卡交付 **Markdown zip、HTML、PDF** 三种（免费档的全部）。Word 与批量导出在 EXP-02（Pro）。

旧版的「导出 Word」是坏的：`kepler_web/src/views/note/Editor.vue:255` 调用了未导入的 `htmlDocx`。旧版的「导出 PDF」用 html2canvas 截图拼页，导出的是图片、文字不可选。

## 决策

### 1. HTML 渲染器手写，不引 `remark-rehype` + `rehype-stringify`

依赖方向规则里 `exporters` 只能依赖 `core`/`shared`。即便引入 rehype，也只是把「mdast 节点 → HTML 标签」这个映射换个人写一遍，而我们需要的子集很小（块级 9 种 + 行内 8 种）。

自己写的好处是能精确控制输出：**自包含单文件**（样式内联、图片可 base64、`@media print` 让打印效果也可用）。

解析用 `remark-parse` + `remark-gfm` + `remark-frontmatter`，与 `editor` 的 `parseMarkdown` 一致，行为可预期。

### 2. `remark-frontmatter` 必须加，否则 frontmatter 会变成正文

不加时 `---\ntitle: x\n---` 被解析成「分割线 + setext 标题」，导出件里会出现一个内容是 `title: x` 的大标题。这是测试抓到的（`frontmatter 不进正文` 那条），不是预想到的。

### 3. zip 手写，不引 `yazl`/`fflate`

`workspace.test.ts` 要求每个外部依赖都在 ADR 里论证。我们只需要「若干个已知长度的文件按 store 方式打包」，zip 的 store 模式是两个头 + 中央目录，约 120 行。

代价是**不压缩**。导出的 Markdown 是小文本，图片本身已是压缩格式，deflate 收益有限。真要压缩时只要替换 `buildZip` 一个函数。

测试里**自己解析回中央目录**验证结构（路径、大小、本地头偏移、数据落点），而不是「写完看字节数 > 0」——后者证明不了包是对的。

### 4. PDF 用 `printToPDF`，不用 html2canvas

旧方案导出的是图片：文字不可选、不可搜、打印发虚、文件大几倍。

实现上起一个 **隐藏 BrowserWindow**，`nodeIntegration: false` / `contextIsolation: true` / `sandbox: true`、**不加载 preload**，用 `data:` URL 加载 HTML，等 `document.fonts.ready` 后调 `printToPDF`。`finally` 里 `destroy()`——隐藏窗口不销毁会一直占内存，还会拖住 `app.quit`。

PDF 与 HTML 共享同一个渲染器，所以「导出的 HTML」和「导出的 PDF」看起来是同一个东西。

### 5. 附件按「笔记所在目录」解析

E2E 抓到的真 bug：笔记 `导出测试/x.md` 里的 `![图](p.png)` 指的是 `导出测试/p.png`，一开始按库根解析，导致导出的包里附件缺失、HTML 里图片没内联。

两处都要修：主进程收集附件时以 `noteDir` 为基准；HTML 渲染的 `resolveImage` 也以 `noteDir` 为基准（每篇笔记各自构造 options，因为基准目录不同）。

越界路径（`../../etc/passwd`）返回 `null`：导出只是读，但路径守卫不该因此缺席。

### 6. 只收「真的引用到」的附件

不把整个库的附件都打包：一个图片库可能几百 MB，绝大多数文件用不到。扫描笔记里的 `![](x)` 与 `![[x]]` 两种写法。

读不到的附件跳过：不该因为一张图缺失就整个导出失败。

### 7. `[[双链]]` 转标准链接时跳过代码块

`convertWikiLinks` 先用 `splitByCode` 把文档切成「代码段 / 非代码段」，只在非代码段里替换。否则代码示例里的 `[[x]]` 会被改成链接——那是字面量。

`encodeURI` 不编码 `#`，这正好符合预期：`[[目标#小节]]` → `[目标#小节](目标#小节.md)`，`#` 作为 URL 片段保留。

### 8. `![[嵌入]]` 不转换

嵌入可能是图片、可能是笔记，转成 `![](目标)` 在多数情况下对，但本卡不猜用户的附件布局。保留原样 + 报告里说明。

### 9. 先选保存位置，再执行

大文档渲染 PDF 要几秒。如果先渲染再问「存哪」，用户等完才被问，体验很差。所以 `pickSavePath` 在 `export.run` 之前调。

`savePath` 是可选的：不传时返回 base64，renderer 可以用 Blob 触发下载（留给将来的「一键导出到下载目录」）。

## 验证

- 单测：`packages/exporters/tests/` **48 个**
  - `export.test.ts`（34）：CRC32 标准向量、zip 结构与条目数、DOS 时间、路径规范化、转义、双链转换（含锚点/别名/嵌入/代码块）、三格式导出、MIME 猜测、base64
  - `html.test.ts`（14）：标题层级、列表（含 start 与嵌套）、任务列表、代码块语言与转义、表格对齐、引用/分割线、链接/图片、frontmatter 不进正文、标题转义
- E2E：`apps/desktop/tests/e2e/viewers.mjs` 第 14 组
  - zip：`PK` 头、中央目录 2 个条目、包内含 `[另一篇](`（双链已转）
  - HTML：`<!doctype html>` 开头、`data:image/png;base64,` 内联、`<h1>` / `<table>` / `<style>` 都在
  - PDF：`%PDF-` 头、体积 > 1KB
- 全仓：`pnpm test` **49 文件 578 测试**；`pnpm check` 六步全绿。

## 顺带补的能力

- `Vault.readBinary` —— ED-03 只加了 `writeBinary`，导出要读图片才发现缺。
- `app.pickSavePath` IPC 通道（保存对话框）。
- `handleIpc` 保留原始错误 message（IMP-01 时改的，本卡继续受益）。

## 行数问题

- `ExportDialog.vue` 391 行 → 样式外置到 `styles/export-dialog.css`（`.zz-export` 前缀）
- `export.test.ts` 443 行 → 拆出 `html.test.ts`
- `ipc.ts` 413 行 → 把导入/导出契约抽到 `import-contracts.ts`

## 遗留

- **Word 导出与批量导出未做**（EXP-02，Pro）。
- **长图导出未做**（手册列在 EXP-01，需要 `capturePage` 分段拼接）。
- **PDF 的 data URL 有长度上限**：约 2MB（取决于 Chromium 版本）。超大文档会失败，届时需回退到临时文件 + `loadFile`。
- **zip 不压缩**：见决策 3。
- **附件不会被重命名去重**：包内保留原路径，两个笔记引用同名不同目录的图片时会各自带上（路径不同，不冲突）。
- **导出的 Markdown 里 `![[嵌入]]` 未处理**：见决策 8。
