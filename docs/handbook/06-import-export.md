# 06 导入与导出

## 导入框架（packages/importers）

```ts
interface Importer {
  id: string;                         // 'obsidian' | 'notion' | 'enex' | ...
  label: string;
  accepts: { dirs?: boolean; extensions?: string[]; url?: boolean };
  pro: boolean;                       // 是否 Pro 功能（00 定价）
  scan(input, ctx): Promise<ImportPlan>;        // 只做分析，不写任何文件
  run(plan, ctx): AsyncIterable<ImportEvent>;   // 逐条产出进度和结果，可以取消
}
interface ImportPlan { items: PlanItem[]; warnings: string[]; stats: {...} }
interface PlanItem { source: string; targetPath: string; kind: 'note'|'attachment'; conflict?: 'exists'|'renamed' }
```

**统一流程**（界面上是一个向导）：

1. **选择来源**：选文件、文件夹、zip 压缩包或 URL。
2. **选择目标**：默认是笔记库下的 `导入/<来源>-<日期>/` 目录。
3. **预览计划**（`scan`）：显示将要生成的笔记数、附件数、冲突（重名时按"跳过 / 重命名 / 覆盖"处理）、警告。
4. **执行**（`run`）：在 worker 里跑，显示进度条，可以取消。取消后已写入的文件保留，并且在报告里列出。
5. **报告**：成功、失败、警告的明细，可以导出成 Markdown 文件。

**统一要求**：

- 导入过程**不修改源文件**；zip 解压到临时目录，完成后删除。
- 防 zip 炸弹：解压后总大小超过 5GB、文件数超过 10 万，或者有路径穿越（`../`）的，直接拒绝。
- 所有 HTML 都先过 DOMPurify，再用 turndown 加 GFM 插件转成 Markdown。图片下载或复制到附件目录，然后改写引用。
- 导入的笔记在 frontmatter 里写 `source` 和 `imported: <导入器id>@<日期>`。保留原始的创建和修改时间（写进 frontmatter，同时用 utimes 设置文件时间）。
- 导入完成后自动触发增量索引。
- 每种来源要有脱敏后的 fixture，以及对应的单元测试（02）。
- 附件的源身份不一定是一个文件：`.tnote` 里的图片是「源笔记 + 第几张图」（`PlanItem.assetIndex`），引擎通过 `ExecuteOptions.writeAttachment` 让导入器自己决定字节从哪来。`transformNote` 允许返回 Promise（迁移过程要读图/下载）。

## 导入来源

| ID | 来源 | 输入 | 要点 | 优先级 / Pro |
|---|---|---|---|---|
| `markdown` | Markdown 文件夹、Obsidian 库、Typora、Logseq（只取 md） | 文件夹 | 原样复制；附件跟着复制；`[[链接]]` 不用改；识别 Obsidian 附件目录配置（`.obsidian/app.json` 的 `attachmentFolderPath`）；可选择"直接把这个文件夹作为笔记库打开"，不复制 | ★ 免费 |
| `tnote` | 旧版知周 | 文件夹或 `.tnote` | Tiptap JSON → Markdown，详见 03 迁移与 ADR 0028 | ★ 免费 |
| `html` | 单个 HTML 或网页另存为得到的"HTML + _files 目录" | 文件 | 用 Readability 提取正文（可选），转成 Markdown；`_files` 目录里的资源作为附件 | ★ 免费 |
| `docx` | Word | 文件（可以多选） | mammoth 先转 HTML，再转 Markdown；内嵌图片导出成附件；保留标题层级、列表、表格 | ★ 免费 |
| `pdf` | PDF | 文件 | 两种方式可选：① 作为附件放进笔记库（加入索引，可以检索）；② 抽取文字生成 Markdown 笔记（版式复杂时质量一般，要提示用户） | ★ 免费 |
| `notion` | Notion 导出（选 Markdown & CSV） | zip | 去掉文件名和链接里的 32 位 UUID 后缀；修复相对链接；数据库导出的 CSV 转成 Markdown 表格，CSV 原文件作为附件保留；处理嵌套页面目录 | ★ Pro |
| `enex` | 印象笔记 / Evernote | `.enex` | 用流式 XML 解析（sax），支持大文件；ENML 转 HTML 再转 Markdown；`<en-media>` 按 hash 对应到 base64 资源，导出成附件；`<en-todo>` 转成任务列表；标签写进 frontmatter；笔记本对应成目录 | ★ Pro |
| `yuque` | 语雀 | 语雀导出的 Markdown 或 `.lakebook` | Markdown 包走 `markdown` 导入器；`.lakebook` 已实现（ADR 0046：tar 解包 + 双层 meta + 目录树还原），图片暂保留 CDN 链接 | 二级 Pro |
| `feishu` | 飞书文档 | 用户导出的 docx 或 md | 走 `docx` / `markdown` 导入器，提供引导说明 | 二级 |
| `youdao` | 有道云笔记 | 官方导出的格式 | **需调研**导出格式，能导出 docx/md 的就复用现有导入器 | 二级 |
| `web` | 网页剪藏 | URL（可以批量） | 在主进程用隐藏的 BrowserWindow 打开（独立 session、不加载 preload、禁止弹窗），等页面加载完，提取正文，下载图片，转成 Markdown；微信公众号文章要特别处理图片懒加载（`data-src`） | ★ 单篇免费，批量 Pro |
| `clipboard` | 剪贴板 | — | 粘贴富文本时自动转成 Markdown（编辑器功能）；以后和 pasteguana 联动：通过 `zznote://capture` 协议接收内容 | v3.1 |

**IMP-04 已实现 Notion 与印象笔记**（ADR 0045）：`notion-importer.ts` / `enex-importer.ts`。

- **UUID 用前瞻匹配**：`/hex32$/` 对带扩展名的文件永远匹配不上（UUID 后面有 `.md` 挡着）。
- **hash 是两种编码**：`en-media` 里是 hex，resource 的 `<hash>` 里是 base64，解码再转才能对上。
- **附件缺失用可见文字**：HTML 注释会被转换器吞掉。
- fixture 按格式规范手写，真实导出样本到货后做兼容验证（见 ADR 遗留）。

**IMP-05 已实现纯逻辑层**（ADR 0039）：`packages/importers/src/clip/`。

- **不引 Readability**：它要 jsdom（几十 MB），而本仓 HTML 解析器已是手写 tokenizer。改用「按文本密度打分」的简化版，对博客/新闻/公众号够用，SPA 会失败（那本来也需要浏览器渲染）。
- **懒加载属性优先于 `src`**：公众号的 `src` 是 1×1 透明 GIF，真实地址在 `data-src`。按 `data-original → data-actualsrc → data-src → ... → src` 顺序取，且每个值先过占位图检测。
- **抓页面与下载图片由主进程注入**（`clipPage` 接受 `fetchImage`）：本包必须保持纯 Node，供 MCP 进程与测试复用。

## 导出（packages/exporters）

| 格式 | 方案 | 说明 |
|---|---|---|
| Markdown | 原文件，附件一起打成 zip；可以选择把 `[[链接]]` 转成标准 Markdown 链接、把附件路径转成相对路径 | 免费 |
| HTML | 用和预览相同的渲染管线生成单个 HTML 文件，图片内联成 base64（可选），样式内联 | 免费 |
| PDF | 用隐藏窗口加载导出的 HTML，再调用 `webContents.printToPDF`，支持页眉页脚、目录、分页。**不再使用** html2canvas + jsPDF（旧方案效果差，导出的是图片） | 免费；高级模板 Pro |
| Word | **自写 OOXML**（ADR 0031，不引 `docx` 库）：`.docx` 就是 zip + `word/document.xml`，生成端比解析端简单得多。支持标题（`Heading1~4`）、粗/斜/删除线/行内代码、链接、列表、引用、代码块、表格、图片（内联进 `word/media/`，同图只存一份，缺附件降级成文字） | Pro |
| 图片 | 长图：隐藏窗口截图 `capturePage`，分段拼接 | 免费 |
| 批量 | 走独立通道 `export.batch`：多篇 → 一个目录多文件，**单篇失败不中断整批**并逐条报告。同名文件加序号，**不覆盖已有文件**（只查本批 `Set` 不查磁盘会静默覆盖，E2E 抓到过） | Pro |

旧版"导出 Word"功能是坏的（`kepler_web/src/views/note/Editor.vue:255` 调用了没导入的 htmlDocx），不要沿用。

**Word 的能力降级**（ADR 0031 记录）：列表用「左缩进 + `•`/`1.` 字面量」，不生成 `word/numbering.xml` 多级编号（代码量翻倍、视觉收益极小）；没有 TOC 域；表格不支持合并单元格；链接是「文字 + 括号里的 URL」而非真正的 `w:hyperlink`。图片固定 6 英寸宽、按 4:3 估高（不解码拿真实尺寸，那要引图像库）。
