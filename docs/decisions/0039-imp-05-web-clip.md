# 0039 IMP-05 网页剪藏：不引 Readability、懒加载图片必须优先于 src、抓页面留给主进程

- 状态：已接受
- 日期：2026-11-15
- 任务卡：IMP-05（依赖 IMP-01）

## 背景

手册 06 给的方案是「隐藏 BrowserWindow 打开页面 + Readability 提取正文 + 下载图片转 Markdown」。

本卡交付**纯逻辑部分**：正文提取、懒加载图片归一、HTML → Markdown 管线。抓页面与下载图片由主进程注入——`packages/importers` 必须保持纯 Node（MCP 进程与测试都要用）。

## 决定

### 1. 不引 `@mozilla/readability`

它依赖 `jsdom`（几十 MB，还要装原生模块的替代实现），而本仓的 HTML 解析器是手写的轻量 tokenizer（IMP-02）。为一个「挑出正文」的功能引入整套 DOM 实现不划算。

自己实现的是 Readability 核心思路的简化版：**按文本密度给区块打分**，选分数最高的。

对博客/新闻/公众号这类主流页面足够；对高度依赖 JS 渲染的 SPA 会失败——那种情况本来也需要浏览器渲染，纯算法解决不了。

### 2. 候选门槛看「子树文本量」，打分看「自身文本量」

这两者**必须分开**：

- **门槛**用子树文本量：只看直接文本会让 `<article>`（本身没文字，文字都在 `<p>` 里）永远进不了候选。
- **打分**用自身文本量：用子树会让父节点天然占优（`<body>` 永远最高分）。

第一版把两者都写成「直接文本量」，结果是 `<article>` 进不了候选，选中那个最长的 `<p>`，**把标题和图片全丢掉**——剪出来的笔记既没标题也没图。单测抓到的。

### 3. 祖先优先：不让「最深的 `<p>`」赢

即使门槛修好了，最深的 `<p>` 仍然分数最高（它没有子块分摊密度）。所以选完最高分后要检查「是否有某个候选是它的祖先，且分数差距 < 1.3 倍」——有就选祖先，保留结构。

### 4. 懒加载属性必须优先于 `src`

这是网页剪藏**最经典的失败模式**：

| 站点 | 结构 |
|---|---|
| 微信公众号 | `<img data-src="mmbiz.qpic.cn/..." src="data:image/gif;base64,R0lGOD...">` |
| 知乎 / Medium | `data-original` / `data-actualsrc` |
| 通用 | `src="placeholder.gif" data-src="real.jpg"` |

直接取 `src` 会下到一堆 1×1 透明 GIF，剪藏结果全是空白。

所以 `pickImageUrl` 按 `data-original → data-actualsrc → data-src → data-lazy-src → data-url → src` 的顺序检查，且**每个候选值都要先过 `isPlaceholder`**（有些站点的懒加载属性本身也是默认图）。

### 5. `serialize` 必须保留懒加载属性

正文提取阶段的 `serialize` 会重建 HTML，只保留白名单属性。第一版白名单只有 `href/src/alt/title`，于是**微信公众号的 `data-src` 被丢掉**，后续的图片处理拿不到真实地址。

这是「两个模块各自都对、拼起来就错」的典型：`extract` 负责提取、`images` 负责取地址，中间那一步白名单把关键信息删了。

### 6. 图片下载失败不能毁掉整篇

一张图 404 就整篇失败是最糟的体验。失败时**保留原地址**并在 HTML 里标 `data-clip-failed="1"`，同时把地址收进 `failedImages` 让调用方能提示「3 张图片没能下载」。

### 7. YAML 里的 URL 必须加引号

`source: https://example.com/a` 在 YAML 里会被解析成嵌套结构（`source: {https://example.com/a: null}`）。所以 `yaml()` 的安全字符集里**不含冒号与 `#`**，URL 一律加引号。

第一版把冒号算进安全字符，导致 frontmatter 解析出错——单测抓到的。

### 8. 图片文件名用「序号 + 短哈希」

页面里的图片常叫 `640.png`、`image001.png`，按原名会互相覆盖。`clip-01-a3f9c2.png` 既保证唯一，又能看出顺序。

## 验证

`pnpm check` 六步全过；`packages/importers` 新增 27 条测试（用真实页面结构 fixture，不是随手编的 HTML）。

单测只负责**逻辑正确**，截图对照由人工验收——真实页面的脏数据（嵌套标签不闭合、属性里带引号、极长 base64）是 fixture 无法穷举的。

## 后果

- 主进程侧只需实现「用隐藏 BrowserWindow 抓页面 HTML」+「下载图片字节」，接上 `clipPage` 即可。
- `clipPage` 的参数（`url` / `fetchImage` / `now`）都是注入的，测试可以完全离线。

## 遗留

- **抓页面未实现**：隐藏 BrowserWindow、独立 session、不加载 preload、禁止弹窗——这些在主进程，需要真实 Electron 环境验证。
- **批量剪藏未做**：手册说「单篇免费、批量 Pro」，批量需要队列与限速，属界面 + 授权层。
- **不处理相对链接**（`<a href="/other">`）：剪藏只保留文本与图片，链接仍是相对路径，点开会 404。要修得决定「转绝对」还是「丢弃」。
- **不抓 `<table>` 的复杂结构**（合并单元格）：转 Markdown 时会丢结构。
- **微信公众号的 `js_content` 隐藏机制**：有些文章正文初始 `display:none`，等 JS 展开后才可见。若 BrowserWindow 抓得太早会拿到空内容，需要等 `dom-ready` + 短暂延迟（属主进程侧）。
- **没有 Readability 的「清理」步骤**（去 `style` 内联、去空 `<div>`）：当前靠 `serialize` 的白名单已经过滤得差不多，但长页面里残留的空容器会变成多余空行。
