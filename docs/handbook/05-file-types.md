# 05 文件类型支持

## 原则

- 文件树里显示笔记库中的**所有文件**（可以在设置里隐藏某些类型）。
- 每种类型都有一个"查看器"，统一接口：`registerViewer({ kinds, extensions, component, canEdit, extractText })`。不认识的类型使用兜底查看器。
- 查看器里所有对外部内容的渲染都必须是安全的：不执行文件中的脚本（HTML 例外，但只在隔离环境中执行），不访问网络（除非用户明确允许）。
- `extractText` 用来建索引（03），这样知识库能检索各种文件，不只是 Markdown。

## 支持矩阵

| 类型 | 扩展名 | 查看方式 | 编辑 | 索引 | 优先级 |
|---|---|---|---|---|---|
| Markdown | md, markdown, mdx（mdx 按纯 md 处理） | 编辑器（04） | ✅ | ✅ | ★ |
| 纯文本 | txt, log | CodeMirror | ✅ | ✅ | ★ |
| 代码和配置 | js ts py go rs java c cpp sh json yaml toml xml sql css 等 | CodeMirror，带语法高亮 | ✅ | ✅（截断到 200KB） | ★ |
| CSV/TSV | csv, tsv | 表格视图（虚拟滚动）+ 源码视图 | 源码 | ✅ | ★ |
| HTML | html, htm | **沙箱预览**（见下文）+ 源码视图 | 源码 | ✅（去掉标签） | ★ |
| 图片 | png jpg jpeg gif webp svg avif bmp ico | 图片查看器（缩放、旋转、显示 EXIF 信息） | ❌ | 文件名 | ★ |
| PDF | pdf | PDF.js 本地渲染，可翻页和缩放 | ❌（标注放到 v3.1） | ✅ | ★ |
| Word | docx | docx-preview（或 @vue-office/docx） | ❌ | ✅（mammoth） | ★ |
| Excel | xlsx, xls | SheetJS 解析 + 表格视图（多工作表） | ❌ | ✅（按工作表截断） | ★ |
| PPT | pptx、ppt | PPTX 逐页渲染，可滚动或用上一页、下一页切换。macOS 旧版 PPT 通过系统快速查看渲染，支持同样的导航。 | ❌ | PPTX 抽取文字 | 二级 |
| 音频 | mp3 m4a wav ogg flac | `<audio>` 播放 + 波形（可选） | ❌ | 文件名（转写放到 v3.1） | ★ |
| 视频 | mp4 webm mov | `<video>` 播放 | ❌ | 文件名 | ★ |
| 电子书 | epub | epub.js（v3.1） | ❌ | ✅ | 二级 |
| 白板 | excalidraw | Excalidraw 组件（v3.1） | ✅ | 文本 | 二级 |
| 旧版笔记 | tnote | 提示迁移（03） | — | — | ★ |
| 其他 | * | 信息卡：图标、大小、修改时间、"用系统应用打开"、"在文件夹中显示" | — | 文件名 | ★ |

- **许可证注意**：SheetJS 社区版要从官方 CDN 的 tgz 安装（npm 上的旧版本有漏洞），许可证是 Apache-2.0。pdf.js 是 Apache-2.0。docx-preview 是 Apache-2.0。@vue-office 是 MIT。选定后写进 ADR。
- 大文件：超过 50MB 先提示，再打开；查看器内部尽量用流式或分页加载。
- `vault.readPreview` 读取笔记库内最多 192 MiB 的 PPTX，或最多 64 MiB 的 PDF、旧版 PPT。PDF 由本地 Worker 分页处理。PPTX 从可见的隔离视口分批装载，文字和首图作为回退。PPTX 和旧版 PPT 共用滚动视口与页码，见 ADR 0087 至 0089。

## HTML 安全预览（重点）

HTML 文件可能来自网页保存、导出、AI 生成，里面可能有脚本。要求：**默认不执行脚本，确实需要时在完全隔离的环境里执行。**

**模式一：安全预览（默认）**

- 渲染方式：`<iframe sandbox="" srcdoc=...>`。`sandbox` 属性为空，表示禁用脚本、表单、弹窗、同源访问。
- 渲染前用 DOMPurify 清洗（`WHOLE_DOCUMENT: true`，保留 `<style>`）。
- 相对路径的资源（图片、CSS）改写成 `zznote-file://`，并且只能访问该 HTML 文件所在目录及其子目录。
- 远程资源（http/https 的图片和 CSS）默认拦截，顶部提示"已阻止远程内容 · 加载"。用户点了"加载"后，本次会话内对这个文件放行。
- iframe 加上 CSP `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; ...">`，双重保险。

**模式二：交互预览**（用户对单个文件点"允许运行脚本"，需要二次确认）

- 用独立的 `WebContentsView`（或 `<webview>`）加载，配置 `partition: 'temp:html-preview-<随机>'`、`sandbox:true`、`contextIsolation:true`、`nodeIntegration:false`，**不加载 preload**。
- 通过 `session.webRequest` 拦截：默认只允许 `zznote-file://` 访问本文件所在目录；远程请求按模式一的规则处理。
- `setWindowOpenHandler` 统一拒绝；`will-navigate` 只允许本文件内的锚点跳转。
- 关闭标签页后销毁这个 view 和它的 partition。
- 每个文件的"允许运行脚本"选择记在 `.zznote/config.json`，可以撤销。

**其他功能**：

- 源码视图（CodeMirror）和预览之间切换；编辑源码保存后，预览自动刷新。
- 一键"转换为 Markdown 笔记"（走 06 的 HTML 导入器）。

**必须的测试**：

1. 文件里的 `<script>alert(1)</script>` 在模式一下不执行。
2. `<img src=x onerror=...>` 不执行。
3. `<a href="file:///etc/passwd">` 无法访问。
4. 在模式二下，`window.require`、`process`、`window.zz` 都是 `undefined`。
5. `fetch` 访问笔记库目录以外的路径被拒绝。

## 文件树

- 树形结构，节点懒加载。支持：拖拽移动（跨文件夹）、多选、重命名（F2）、新建笔记或文件夹、复制路径、在系统文件管理器中显示、按名称/修改时间/类型排序、显示或隐藏某些文件类型、置顶。
- 快速打开：`Cmd/Ctrl+P` 模糊搜索文件名（基于 `files_trgm` 表）。全文搜索：`Cmd/Ctrl+Shift+F`（见 08 的快速搜索）。
- 外部（Finder 或其他编辑器）对文件的改动，要实时反映到文件树和已打开的标签页上。
