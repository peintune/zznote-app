# 0021 PV-01 查看器框架：注册表分派、CSV 手写状态机、PDF/Office 先走兜底

- 状态：已接受
- 日期：2026-11-15
- 关联：PV-01，手册 `05-file-types.md`、ADR 0014（UI-01 外壳）

## 背景

手册 05 的原则：

> 每种类型都有一个「查看器」，统一接口 `registerViewer({ kinds, extensions, component, canEdit, extractText })`。不认识的类型使用兜底查看器。

本卡交付**框架 + 六类基础查看器**（文本、代码、CSV、图片、音视频、兜底）。PDF 与 Office 留到 PV-03。

## 决定

### 1. 分派逻辑放在 `lib/viewers.ts`，是纯函数

`resolveViewer(relPath)` 返回一个 `ViewerDescriptor`，包含 `kind` / `canEdit` / `extractText` / `sizeLimit`。

**为什么不把 if-else 写在组件里**：类型会持续增加（PDF、Office、EPUB、Excalidraw），散在模板里必然有遗漏。集中成一张表 + 一个纯函数，可以在 Node 里单测，也能被 UI-02 的文件树图标复用。

注册表**顺序即优先级**：先命中的先用。目前没有重叠扩展名，但保留这个语义方便后续加「更具体的类型」（如 `.min.js` 优先于 `.js`）。

### 2. CSV 用手写状态机，不引 papaparse

需求只有「解析成二维数组用于展示」，一个 50 行的 RFC 4180 最小实现就够：

- 双引号包裹的字段（内部可含分隔符与换行）
- `""` 转义成一个字面量 `"`
- CRLF / LF 两种行尾
- 最后一行没有换行也能收

**收益**：导出（EXP 系列）时能复用同一个解析器，不必为了「写 CSV」再引一个库；`papaparse` 有 45KB，对这个需求过重。

### 3. PDF 与 Office 先走兜底，不装半成品

手册 05 要求 PDF 用 pdf.js、Word 用 docx-preview、Excel 用 SheetJS。这些都是**重量级依赖**：

| 库 | 体积 | 许可证 |
|---|---|---|
| pdf.js | ~1MB（含 worker） | Apache-2.0 |
| SheetJS 社区版 | ~900KB | Apache-2.0 |
| docx-preview | ~200KB | MIT |

本卡把它们全部留给 **PV-03**（那张卡的标题就是「PDF、Word、Excel、PPT 查看器」）。现在装会让 renderer bundle 从 1.5MB 涨到 3MB+，而功能只有一个「能打开但很可能排版错乱」的半成品。

兜底信息卡已经给出「类型、大小、修改时间」，比「装个跑不动的查看器」更有用。

### 4. 文件树改为显示所有文件

`isVisibleFile()` 只排除：隐藏文件/目录（`.` 开头）、`Thumbs.db`、`desktop.ini`。

**附件目录 `附件/` 不排除**——ED-03 的图片需要能被看到。这是与之前「只显示 md」的**行为变更**，符合手册 05「文件树里显示笔记库中的所有文件」。

### 5. 大文件先提示再打开

`exceedsLimit()` 检查 50MB（手册 05 的阈值），超限时显示「文件较大（NX MB），打开可能较慢」+「仍然打开」按钮。

**只在文本类生效**：图片/视频没有上限（浏览器流式加载，不会一次性读进内存）。

### 6. 图片查看器做缩放与旋转，不做 EXIF

手册 05 要求「缩放、旋转、显示 EXIF 信息」。前两个做了（`transform: scale/rotate`），EXIF 没做：

- 需要解析 JPEG 的 APP1 段（约 100 行二进制解析）
- 对 PNG/WebP 完全无意义
- 真正需要 EXIF 的场景（拍照时间、GPS）在笔记应用里价值不高

`data-width` 的渲染由浏览器处理，EXIF 的 orientation 会自动应用（Chromium 已处理）。

### 7. 音视频用原生 `<audio>` / `<video>`

Electron 内置 Chromium 已支持 mp3/m4a/wav/ogg/flac 与 mp4/webm。引 `video.js`（~400KB）对「播放一个本地文件」没有额外价值。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| if-else 分派写在组件里 | 类型增多后必然遗漏，且无法单测 |
| 引 papaparse | 45KB 换一个 50 行能写完的解析器 |
| 现在装 pdf.js / SheetJS | 让 bundle 翻倍，且 PV-03 才是有完整需求的那张卡 |
| 文件树只显示 md | 违反手册 05「显示所有文件」 |
| 图片查看器做 EXIF | 100 行二进制解析，对 PNG/WebP 无意义 |
| 引 video.js | 原生 `<video>` 已够用 |

## 验收（冒烟）

`apps/desktop/tests/e2e/ui-shell.mjs` 第 12 段（`pnpm test:e2e`）：

造 4 个不同类型的文件后逐个点开：

1. ✅ **CSV** → `.csv-viewer table` 渲染，表头「名称」可见，**引号内的 `含,逗号` 没被拆列**
2. ✅ **代码 `脚本.js`** → `.text-viewer textarea` 出现，内容含 `const a = 1`
3. ✅ **图片 `图.png`** → `.image-viewer img` 加载成功（`naturalWidth > 0`）
4. ✅ **未知类型 `未知.xyz`** → `.fallback` 信息卡，显示文件名与「修改时间」

`apps/desktop/tests/csv.test.ts`（24 个用例）：CSV 全部边界（引号、转义、字段内换行、CRLF、缺列）、`delimiterFor`、`takeRows`、`extensionOf`（多级扩展名、无扩展名、点开头）、`resolveViewer` 分派、`exceedsLimit` 只对文本类生效、`formatSize` 换算与异常值。

## 影响

**没有新增任何依赖**。本卡全部是自有代码。

**对其他卡**：

- **PV-02（HTML 安全预览）**：`lib/viewers.ts` 的 `html` 条目已就位，只需把 `html` 的渲染从 `TextViewer` 换成沙箱 iframe。
- **PV-03（PDF/Office）**：在 `VIEWERS` 里给 `pdf` / `office` 补上真实组件即可，分派逻辑不用改；同时要把 `extractText` 设为 `true` 并实现抽取（IDX-01 的索引会消费）。
- **UI-02（文件树）**：`isVisibleFile` 已成为「显示哪些文件」的唯一判据；图标可以按 `resolveViewer().kind` 分派，不必再写扩展名映射。
- **EXP 系列**：`lib/csv.ts` 的解析器可以在导出时反向复用（生成 CSV）。
- **IMP 系列**：导入后的文件类型识别用同一个 `resolveViewer`。

## 遗留与风险

- **PDF / Word / Excel / PPT 没有查看器**（走兜底卡）。这是手册 05 标 ★ 的项，但明确属于 PV-03。
- **代码没有语法高亮**（`TextViewer` 是纯 textarea）。手册 05 要求 CodeMirror，需要 Shiki 或 lowlight，约 +300KB。
- **CSV 没有虚拟滚动**：超过 2000 行只渲染前 2000 行 + 提示。十万行表格的用户体验不佳（但不会卡死）。
- **图片没有 EXIF 展示**（见决定 6）。
- **音视频没有波形图**（手册 05 标「可选」，未做）。
- **兜底卡缺两个按钮**：「用系统应用打开」「在文件夹中显示」，需要主进程新增 `shell.openPath` / `showItemInFolder` 通道（AGENTS.md 规则 6 限制只允许打开笔记库内的文件，需要额外判断）。
- **`extractText` 只声明能力，未实现**：IDX-01 的索引目前只处理 Markdown。非 Markdown 的正文抽取（PDF/docx/xlsx）是 PV-03 的交付物。
- **查看器不处理「文件被外部修改」**：打开中的文件被外部改动后，查看器不会刷新（编辑器有冲突检测，查看器没有）。
- **`.mdx` 按 Markdown 处理**，但 MDX 的 JSX 语法在编辑器里会显示为纯文本。
