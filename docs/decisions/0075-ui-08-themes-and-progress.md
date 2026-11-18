# 0075 UI-08 五套主题与真实检索阅读轨迹

- 状态：已接受
- 日期：2026-11-19
- 关联：UI-08、AI-15、手册07、docs/DESIGN.md、ADR0074

## 背景

用户先要求右上角 AI 按钮、实时显示检索文件和整体美化，再审阅五套设计，明确全部实现，默认青瓷与墨，设置中切换。本卡基于 AI-15 c5594c1，不改变笔记内容、检索评分、会话 schema 或模型质量策略。

## 决定

1. **颜色与明暗分别存储**。colorTheme 只接受 celadon/vermilion/graphite/cobalt/lilac，默认 celadon。theme 保留 light/dark/system；新配置默认 light，旧显式模式保留。选配色时采用其推荐模式（graphite 深，其余浅），用户可随后覆盖。未知值安全回退，不把任意存储值放入 DOM。存储读写被禁用或配额耗尽时，工作台继续挂载、保留内存偏好。
2. **CSS 是唯一配色源**。color-themes.css 的同一选择器适用 html 和设置预览，不使用生成截图作界面或复制预览色值。tokens.css 继续维护间距、语义与代码色、全局滚动条。派生交互色用 CSS color-mix。系统字体，不下载字体，青瓷/朱砂只对品牌与文档 h1 采用本机宋体。
3. **一个可见 AI 入口**。标题栏右上角开合独立 AI 纸页，保留 Cmd/Ctrl+J；不与原 AppPanel 合并。左侧原问答输入替换为调用现有 QuickSearch 的搜索入口。搜索结果统一交给 AppShell.openPath，经过未保存确认，取消保留草稿。平台窗口按钮安全区保留，布局与容器宽度不改变既有拖宽测量语义。
4. **真实事件而非模拟动画**。DeepOptions 增加注入 onProgress，首跳及多跳候选在判定之前回调，最终 selected 与实际返回 evidence 去重路径一致。retrieval 包仍不依赖 AI 或 Electron。不修复/改变旧检索排序规则，也不把候选叫作已选用。
5. **本地有界文件事件**。AiAskEvent 新增严格 retrieval variant，requestId/phase/hop/paths/total；每次最多32个当前批次的相对路径，单路径最多4096，总数单独累计去重。后续跳的名字不被首批文件挤掉，最终报告整个实际候选池再报告 selected，不改变检索排序。只发原请求窗口，不传 Evidence 正文，不写内容日志/遥测。用户明确要求文件反馈，取代旧“事件绝不带路径”的限制，隐私日志禁令继续适用。
6. **界面状态仍从已有过滤器进入**。候选累计去重，selected 替换为最终集合；停止后不接收增量，切库即清空并使旧编号失效；会话刷新失败清除未归属轨迹，避免挂在旧回复上。运行中优先展示最近批次最多5个文件，完成后优先显示最终选用集合并收起；仅保留当前轮运行时明细，历史读取原存储 sources/trace，不升级数据库。
7. **输入与来源**。多行 textarea，Enter 发送，Shift+Enter 换行，原生 isComposing 与 composition 状态双重保护；范围菜单采用非模态 disclosure + 原生 radio/checkbox，Escape/外部点击关闭。纯检索原文直接显示，AI 回答的出处片段按需展开；内容依旧安全文本节点。
8. **统一基础交互**。全局滚动条提供标准及 WebKit 规则，视口内 textarea 禁用手工拖改尺寸。全部十套明暗组合的 UI 三级文字与源码色达到4.5:1，源码镜像上方选区使用独立半透明 token。历史确认表单显式由应用验证。表格工具按钮保留 mousedown.prevent 保护选区，再由 click 响应鼠标及键盘。静态审查清单限定 renderer 源码，排除打包后的 Chromium License 等产物。

## 验证与约束

- 偏好测试覆盖默认、非法数据、旧模式、五套切换与加载；真实 Electron ui08 对设置和工作台逐套截图、刷新保留、搜索入口、IME、多行、范围菜单、停止和780px窄窗。
- 实时事件测试用临时真实索引与受控慢判定器，确认等待判定时已出现文件、最终集合一致；事件契约和会话测试验证上限、去重、取消、旧请求及切库失效。
- pnpm check/test/build、既有 ai08–ai15/ui04/ui05/ui07 回归，以及 ed07 表格工具回归；完整最终结果见 STATUS 和实施计划。
- premium-ui.json、UX-CONTRACT.md 与根 DESIGN.md 入口供静态审查解析；完整视觉规范仍只维护 docs/DESIGN.md。

## 限制

- 五套效果基于实际 Electron macOS 截图；Windows 控制区采用平台 CSS 预留，未在本机运行 Windows。没有新增字体、远端资源或 UI 依赖。
- 无真实模型的回答质量、检索质量或时延评测；本卡只验证真实进度接线与交互。后续 RET-03 负责模型评测。
- 不持久化全部候选名单；重启后仅恢复 AI-15 已存出处与检索概况。未实现任意自定义配色、工具调用或保存会话为笔记。

窄窗同时打开 AI 时，若保留左目录会使正文不足 360px，临时隐藏目录而保留 sidebarVisible 偏好；恢复窗口宽度自动显示。左下角显示目录按钮可关闭 AI 并展开目录。这与原 AppPanel 的临时隐藏策略一致，避免正文挤成细条。

## 最终验收

`pnpm check` 六项、`pnpm build`、150个文件2065条单测、16套真实 Electron 回归和 premium 严格静态审查全部通过。独立审查发现的问题已用单测和实际 Electron RED→GREEN 验证修复。详见实施计划的 Final verification。

实际界面截图：[五主题设置](../design/evidence/UI-08-themes.png)、[实时检索](../design/evidence/UI-08-live-retrieval.png)、[窄窗阅读](../design/evidence/UI-08-narrow.png)。
