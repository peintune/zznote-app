# 0087 PDF 和演示文稿的分页预览、助手成品与引文

- 状态：已接受
- 日期：2026-11-19
- 关联：手册 04、05、07。更新 ADR 0025、0086 中的 PDF 和演示文稿预览。

## 背景

Chromium 的 PDF 嵌入与应用的 `object-src 'none'` 安全策略冲突。PowerPoint 缩略图只覆盖首页。助手耗尽取证轮次时，原有收尾路径会移除文档生成工具。

## 决定

- 使用 Apache-2.0 的 `pdfjs-dist@6.5.438`。应用提供本地 Worker、字库和字符映射，在 Canvas 绘制当前页。保留原有嵌入限制。
- 使用 Apache-2.0 的 `@aiden0z/pptx-renderer@1.4.0`，按需渲染幻灯片。本地页面用不带同源权限的独立 iframe 运行，接收当前 PPTX 字节，禁止网络和应用 IPC。macOS 旧版 PPT 由 Quick Look 生成，清理后在禁用脚本的 iframe 展示。
- 要求导出 PDF、Word 或 HTML 的任务在工具预算内单独保留成品生成轮次。若模型在成品轮直接给出 Markdown 草稿，宿主将草稿交给同一导出工具暂存。成品保存仍由用户选择位置。
- 助手回答复用 Markdown 解析器，用文本和组件渲染内容。正文引用保留原编号。Markdown 索引与摘录过滤页面导航、样式和脚本，保留原文行号。索引指纹更新后按原流程重建本地索引。相关笔记继续使用本地索引。

## 证据

PDF.js 和 PPTX 渲染器的 API 与许可证以安装包和上游项目为准。 [PDF.js](https://mozilla.github.io/pdf.js/) · [PPTX Renderer](https://github.com/aiden0z/pptx-renderer)

在 macOS Electron 打开双页 PDF、PPTX 和旧版 PPT。使用本地模型接口测试替身触发预算收尾，验证生成 HTML 成品和 Markdown 引文。
