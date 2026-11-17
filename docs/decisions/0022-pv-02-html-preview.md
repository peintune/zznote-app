# 0022 PV-02 HTML 安全预览

- 日期：2026-11-15
- 状态：已接受
- 相关：手册 05「HTML 安全预览」

## 背景

HTML 文件可能来自网页保存、导出、AI 生成，里面可能带脚本、事件属性、外部追踪资源。手册 05 要求「默认不执行脚本」，并给了三条必须的测试：`<script>` 不执行、`onerror` 不执行、`file://` 不可访问。

本卡只实现**模式一（安全预览）**。模式二（`WebContentsView` 里允许脚本执行）需要主进程侧的独立 partition、`webRequest` 拦截、`setWindowOpenHandler`，且「每个文件的允许脚本开关要写进 `.zznote/config.json`」——这是一整套主进程安全策略，与 PV-02 的渲染层安全不是同一量级，单独开卡更清楚。

## 决策

### 1. 逻辑层放 `packages/preview`，渲染层放 renderer

`packages/preview` 里只有纯字符串处理：远程判定、相对路径解析、资源改写、CSP 注入。**不含 DOMPurify 调用**——DOMPurify 需要真实 DOM，放进去会让这个包在 Node 侧不可 import（评测脚本、MCP 都要复用）。

好处是安全策略成了可单测的数据流（26 个单测），而不是散在组件里的几行正则。

### 2. 三道防线，顺序不能换

```
原文 → DOMPurify 清洗 → 资源改写 → 注入 CSP → iframe sandbox=""
```

- **先清洗**：否则改写正则会碰到被移除标签的残余属性；
- **再改写**：此时文档结构已安全，不会误处理奇怪嵌套；
- **最后注入 CSP**：避免 `<meta>` 被 DOMPurify 的白名单挡掉（显式 `ADD_TAGS: ['meta']`）。

`enterprise` 教训：很多同类实现把 CSP 写在文档开头再由清洗器处理，结果 meta 被丢掉，只剩 `sandbox=""` 单层防护。

### 3. `<base>` 必须移除

这是最容易绕过路径限制的标签：`<base href="https://evil.com/">` 会让后续所有相对路径解析到攻击者域名。DOMPurify 默认保留它，因此：

- `FORBID_TAGS` 里显式加 `base`；
- `rewriteResources` 里再做一次正则移除（双保险，因为清洗配置可能被别人改动）。

### 4. 远程资源默认拦截，但**移除属性而不是移除标签**

图裂比整块消失更容易理解——用户看到「这里本该有张图」才会去点「加载」。同时计数并显示「已阻止 N 项远程内容」，让授权是**有信息的选择**。

放行状态是组件内 ref，换文件即重置：A 文件的放行不该影响 B 文件，也不写盘（模式二才需要持久化）。

### 5. `srcset` 逐个 URL 处理

`srcset="a.png 1x, https://x/y.png 2x"` 里混着本地和远程。整体替换会漏，整体删除会丢本地图。实现上按逗号切、逐个判断、重新拼。

### 6. 越界路径返回 `null`，属性清空

`resolveWithinBase('notes', '../../etc/passwd')` → `null`。虽然协议处理器本身有路径守卫（CORE-01），提前拦掉能给更明确的提示，也避免依赖下游实现。

编码穿越（`%2e%2e`）在拼接后再解码查一次：浏览器会把编码点号规范化成 `..`。

### 7. 不用 `as const` 修饰 DOMPurify 配置

`SANITIZE_CONFIG` 加了 `as const` 后 `ADD_ATTR: readonly ['target']` 与 DOMPurify 的 `string[]` 不兼容，类型检查直接失败。这类「为不可变而不可变」在这里没有收益。

## 验证

- 单测：`packages/preview/tests/html.test.ts` **26 个**（远程判定、相对判定、路径穿越含编码、资源改写含 `srcset`、CSP 注入、`<base>` 移除）
- E2E：`apps/desktop/tests/e2e/viewers.mjs`，构造一份含 `<base>` / `<link rel=stylesheet>` / `<script>` / `onerror` / `file:///etc/passwd` / 远程图 / 本地图的 HTML：
  - `window.__pwned` 为空 → 脚本与 `onerror` 都没执行
  - iframe 内 `script` 数量 0、`img[onerror]` 数量 0
  - `#escape` 的 `href` 不含 `file:`
  - `#remote` 的 `src` 不含攻击者域名、`#local` 的 `src` 为 `zznote-file://vault/网页/pic.png`
  - `<base>` 数量 0
  - `h1` 文本仍为「标题」（安全不等于空白）
  - 工具栏出现「已阻止 N 项远程内容」
  - 切源码能看到未清洗的原文（源码视图不撒谎）
- 契约定：`pnpm test` **45 文件 485 测试**；`pnpm check` 六步全绿。

## 顺带修掉的问题

`Vault.write` 不自动创建父目录，而 `writeBinary` 会。E2E 写 `网页/evil.html` 时暴露：同一次任务里两个写接口行为不一致，调用方必须记住「哪种写要自己 mkdir」。已统一为自动建父目录（`mkdir` 对已存在目录是 no-op，不影响「文件已存在就报错」的语义，那由版本检查负责）。

## 遗留

- **模式二（交互预览 / 允许运行脚本）未做**：需要 `WebContentsView` + 独立 partition + `webRequest` 拦截 + 配置持久化，单独开卡。
- 「转换为 Markdown 笔记」按钮未接（属 IMP-02 HTML 导入器）。
- 放行状态不持久化（模式一是有意为之，模式二才需要写 `.zznote/config.json`）。
- 预览不注入任何自带样式：网页原文没有 CSS 时是浏览器默认样式，观感朴素但不影响「看内容」。
- `srcdoc` 里内联 `<style>` 保留，但 `@import` 指向的远程 CSS 会被 CSP 拦住（符合预期）。
