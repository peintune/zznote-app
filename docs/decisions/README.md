# 架构决策记录（ADR）

一个决定写一个文件：`NNNN-<短标题>.md`，编号依次递增，**不要修改已经被接受的 ADR**。想推翻某个决定时，新写一篇，并在原 ADR 的状态里写"被 NNNN 取代"。

## 模板

```markdown
# NNNN 标题

- 状态：提议 | 已接受 | 被 NNNN 取代
- 日期：YYYY-MM-DD
- 关联：任务卡 ID、手册章节

## 背景
要解决什么问题，有什么约束。

## 决定
选了什么。

## 备选方案
考虑过但没选的方案，以及不选的原因。

## 证据
验证代码、跑出来的数据、截图、链接。

## 影响
对手册或其他模块的影响；如果需要修改手册，列出要改的章节。
```

## 索引

| 编号 | 标题 | 状态 |
|---|---|---|
| 0001 | [采用单仓库 + 本地 Markdown + SAG2 + 共享平台](0001-foundation.md) | 已接受 |
| 0002 | [M0-01 单仓库骨架的工具链取舍](0002-m0-01-toolchain.md) | 已接受 |
| 0003 | [M0-02 Electron 壳与安全基线实现取舍](0003-m0-02-electron-shell.md) | 已接受 |
| 0004 | [M0-03 CI 与打包安全实现取舍](0004-m0-03-ci-packaging.md) | 已接受 |
| 0005 | [SPK-1 中文分词：坚持 `Intl.Segmenter`](0005-spk-1-chinese-segmentation.md) | 已接受 |
| 0006 | [SPK-2 Markdown 往返保真：remark + 原文切片](0006-spk-2-markdown-fidelity.md) | 已接受 |
| 0007 | [SPK-3 Tiptap 3 扩展：六类全用官方 MIT 包](0007-spk-3-tiptap-extensions.md) | 已接受 |
| 0008 | [SPK-4 `node:sqlite` FTS5：contentless 表要改设计](0008-spk-4-sqlite-fts5.md) | 已接受 |
| 0009 | [SPK-5 SAG2 论文核对与差异清单](0009-spk-5-sag2-review.md) | 已接受 |
| 0010 | [SPK-6 MCP 启动方式选择](0010-spk-6-mcp-launch.md) | 已接受 |
| 0011 | [CORE-01 笔记库模型：双重路径守卫、原子写与冲突协议、回收站注入](0011-core-01-vault-model.md) | 已接受 |
| 0012 | [IDX-01 索引 worker：运行时指纹重建、`contentless_delete=1`、切块与增量策略](0012-idx-01-index-worker.md) | 已接受 |
| 0013 | [ED-01 编辑器核心：remark 原文切片 + LCS 块对齐，不引入任何 Pro 依赖](0013-ed-01-editor-core.md) | 已接受 |
| 0014 | [UI-01 应用外壳：renderer 改用 Vite + Vue，自绘组件不引入 UI 库](0014-ui-01-app-shell.md) | 已接受 |
| 0015 | [UI-02 文件树：自绘递归树、右键菜单 composable、移动用 move](0015-ui-02-file-tree.md) | 已接受 |
| 0016 | [ED-02 编辑器界面：Tiptap 接保真管线，源码模式用 textarea](0016-ed-02-editor-ui.md) | 已接受 |
| 0017 | [RET-01 快速搜索：文件聚合、trigram 长度降级、一个面板两种模式](0017-ret-01-quick-search.md) | 已接受 |
| 0018 | [ED-04 命令菜单与扩展：斜杠命令、折叠块、KaTeX，emoji 不引完整短码表](0018-ed-04-command-menu.md) | 已接受 |
| 0019 | [ED-03 图片：writeBinary 独立通道、宽度走 Obsidian `\|300` 语法](0019-ed-03-images.md) | 已接受 |
| 0020 | [CORE-02 重命名引用更新：offset 精确替换、先改引用后改名](0020-core-02-rename-refs.md) | 已接受 |
| 0021 | [PV-01 查看器框架：注册表分派、CSV 手写状态机、PDF/Office 先走兜底](0021-pv-01-viewer-framework.md) | 已接受 |
| 0022 | [PV-02 HTML 安全预览：三道防线、`<base>` 必须移除、远程默认拦截](0022-pv-02-html-preview.md) | 已接受 |
| 0023 | [IMP-01 导入框架：scan 不写盘、run 用 AsyncIterable、安全规则纯函数化](0023-imp-01-import-framework.md) | 已接受 |
| 0024 | [EXP-01 导出：手写 zip 与 HTML 渲染器、PDF 用 printToPDF、附件按笔记目录解析](0024-exp-01-export.md) | 已接受 |
| 0025 | [PV-03 文档查看器：PDF 交给 Chromium，Office 自研 OOXML 解析](0025-pv-03-document-viewers.md) | 已接受 |
| 0026 | [IMP-02 各来源导入器：自写 HTML 转换、OOXML 下沉 core](0026-imp-02-importers.md) | 已接受 |
| 0027 | [IDX-02 文档正文进索引：抽取即索引、二进制用 size:mtime 做判据](0027-idx-02-doc-indexing.md) | 已接受 |
| 0028 | [IMP-03 旧版 `.tnote` 迁移：不走 ProseMirror headless，保守单向渲染](0028-imp-03-tnote-migration.md) | 已接受 |
| 0029 | [ED-05 双链与标签：反链用 `chunks` 粗筛后回原文精确判定](0029-ed-05-links-tags-backlinks.md) | 已接受 |
| 0030 | [ED-06 模板与历史版本：`{{cursor}}` 返回偏移、快照存旧内容且三个状态分开](0030-ed-06-templates-history.md) | 已接受 |
| 0031 | [EXP-02 Word 与批量导出：自写 WordprocessingML、批量去重必须查磁盘](0031-exp-02-word-batch.md) | 已接受 |
| 0032 | [MCP-01 只读 MCP Server：七个工具、范围白名单用环境变量、产物必须是 asar 外的 .cjs](0032-mcp-01-readonly.md) | 已接受 |
| 0033 | [RET-03 检索评测：合成集现场生成、数据集严格校验、指标口径写死在测试里](0033-ret-03-retrieval-eval.md) | 已接受 |
| 0034 | [AI-01 AI 调用层：移植 pasteguana、补工具调用与多 provider、队列取消要真 abort](0034-ai-01-provider.md) | 已接受 |
| 0035 | [AI-03 Prompt 注册表：客户端持有、未知变量必须报错、结构化输出宽松解析](0035-ai-03-prompt-registry.md) | 已接受 |
| 0036 | [RET-02 SAG2 深度检索：context 与终排池分离、判定降级、小库扩展词阈值](0036-ret-02-sag2-deep.md) | 已接受 |
| 0037 | [AI-06 AI 整理：相关笔记不调 LLM、建议只产不写、模型输出必须校验](0037-ai-06-organize.md) | 已接受 |
| 0038 | [AI-05 问笔记：引用编号必须校验、证据为空不调模型、跨包集成测试放 app 层](0038-ai-05-ask-notes.md) | 已接受 |
| 0039 | [IMP-05 网页剪藏：不引 Readability、懒加载图片优先于 src、抓页面留给主进程](0039-imp-05-web-clip.md) | 已接受 |
| 0040 | [PLT-02 平台层：指纹归一化、授权离线验签、遥测白名单可执行](0040-plt-02-platform.md) | 已接受 |
| 0041 | [PLT-05 遥测接线：关闭时零写入、埋点全在主进程、开关必须落盘](0041-plt-05-telemetry-wiring.md) | 已接受 |
| 0042 | [AI-04 编辑器 AI：词级 diff、补全结果必须校验、状态机防过期响应](0042-ai-04-editor-ai.md) | 已接受 |
| 0043 | [PLT-03 账号与购买：离线优先、网络失败不清授权、token 不明文落盘](0043-plt-03-account-purchase.md) | 已接受 |
| 0044 | [MCP-02 写工具：只做片段替换、不提供整篇覆盖、只读模式仍注册](0044-mcp-02-write-tools.md) | 已接受 |
| 0045 | [IMP-04 Notion 与印象笔记导入：UUID 前瞻匹配、CDATA 剥壳、缺失占位可见](0045-imp-04-notion-enex.md) | 已接受 |
| 0046 | [IMP-06 语雀 lakebook 导入：tar 手写解包、双层 meta、readNote 注入](0046-imp-06-lakebook.md) | 已接受 |
| 0047 | [PLT-01 zznote 接入共享平台：契约对齐测试抓住三处断链](0047-plt-01-zznote-platform.md) | 已接受 |
| 0048 | [AI-02 托管 AI 路由：token 不落盘、hosted 是保留 id、计费不自动重试](0048-ai-02-hosted-routing.md) | 已接受 |
| 0049 | [PLT-04 旧激活码兑换：哈希不落明文、独立函数不碰 platform_command、幂等不占名额](0049-plt-04-legacy-redeem.md) | 已接受 |
| 0050 | [REL-02 更新检查：版本按数字比较、下载地址必须 https、失败静默](0050-rel-02-update-check.md) | 已接受 |
| 0051 | [REL-01 签名与公证接入 CI：守卫从「禁止签名」改为「机密不得进仓库」](0051-rel-01-signing-ci.md) | 已接受 |
| 0052 | [REL-03 法务页面：文案待审定、链接走配置、私钥不能当公钥](0052-rel-03-legal-pages.md) | 已接受 |
| 0053 | [REL-04 Beta 基础设施：反馈入口、幂等键、安装标识不是指纹](0053-rel-04-beta-feedback.md) | 已接受 |
| 0054 | [UI-03 侧栏改版：让开系统按钮、拖拽调宽、文件操作补齐](0054-ui-03-sidebar-polish.md) | 已接受 |
| 0055 | [UI-04 人工测试八项修复：Proxy 不能过 IPC、图片路径要过协议、分栏是左源码右预览](0055-ui-04-feedback-fixes.md) | 已接受 |
| 0056 | [UI-05 面板入口回归与底栏高度统一](0056-ui-05-panel-entry.md) | 已接受 |
| 0057 | [UI-06 会话恢复：标签与当前笔记要能跨重启留下](0057-ui-06-session-restore.md) | 已接受 |
| 0058 | [UI-07 未保存拦截：写路径上三个会丢用户内容的缺口](0058-ui-07-unsaved-guard.md) | 已接受 |
| 0059 | [AI-07 关系靠算不靠写：相关笔记页签](0059-ai-07-related-notes.md) | 已接受 |
| 0060 | [AI-08 问笔记：没有 Key 也必须能用](0060-ai-08-ask-notes.md) | 已接受 |
| 0061 | [AI-09 AI 设置：密钥只进不出](0061-ai-09-settings.md) | 已接受 |
| 0062 | [覆盖安装：新版替代旧版，数据如何迁移](0062-overwrite-install.md) | 已接受 |
| 0063 | [AI-10 接入真实判定器：多跳判定要看见已选证据，失败要如实降级](0063-ai-10-real-judge.md) | 已接受 |
| 0064 | [ED-07 编辑器元素补全：schema 与映射层对齐，公式/脚注/折叠/表格/任务列表/图片缩放](0064-ed-07-editor-elements.md) | 已接受 |
| 0065 | [IDX-03 标签只认笔记：不从代码和网页里抽标签，存量索引增量迁移](0065-idx-03-tag-precision.md) | 已接受 |
| 0066 | [AI-11 问笔记提速：流式输出、可取消、阶段耗时可见](0066-ai-11-ask-streaming.md) | 已接受 |
| 0067 | [AI-12 问笔记范围：只问当前笔记/文件夹，默认只看文档类](0067-ai-12-ask-scope.md) | 已接受 |
| 0069 | [发布范围限定为 macOS 与 Windows](0069-release-platforms.md) | 已接受 |
| 0070 | [安装包直接上传 GitHub Release 草稿](0070-direct-release-assets.md) | 已接受 |
| 0071 | [renderer 构建改用 Vite Node API](0071-vite-node-api.md) | 已接受 |
| 0072 | [修复 macOS 安装包的无效签名](0072-macos-signature.md) | 已接受 |
| 0073 | [判定服务（JEV）作为独立的服务类型](0073-ai-14-judge-provider.md) | 已接受 |
| 0074 | [AI-15 问答右侧栏与本地会话：有限历史、当前证据与检索改写](0074-ai-15-ask-sidebar.md) | 已接受 |
| 0075 | [UI-08 五套主题与真实检索阅读轨迹](0075-ui-08-themes-and-progress.md) | 已接受 |
| 0076 | [AI 钱包与充值](0076-ai-wallet-recharge.md) | 已接受 |
| 0077 | [邮箱注册与每日签到积分](0077-ai-registration-daily-credits.md) | 已接受 |
| 0078 | [已确认的签到与 AI 积分定价](0078-approved-ai-credit-pricing.md) | 已接受 |
| 0079 | [平台实连、签到入口与默认内置 AI](0079-platform-online-and-daily-entry.md) | 已接受 |
| 0080 | [阅读布局、悬浮签到与历史恢复账号门槛](0080-reading-layout-and-account-gates.md) | 已接受 |
| 0097 | [全局快速记录：常驻隐藏小窗、`Alt+Space`，并修复侧栏按钮](0097-global-quick-capture.md) | 已接受 |
| 0096 | [MCP 打包产物启动即崩：动态 `import()` 让 zod 被包成懒初始化](0096-mcp-bundle-dynamic-import.md) | 已接受 |
| 0095 | [MCP 笔记级隐私开关：`mcp: false` 逐篇隐藏](0095-mcp-note-privacy-switch.md) | 已接受 |
| 0098 | [外部 AI（MCP）设置页，启用写权限，并堵住范围白名单的三个绕过](0098-mcp-settings-and-scope-hardening.md) | 已接受 |
| 0099 | [首次启动：说明数据去向，让用户选择是否发送匿名统计](0099-first-run-telemetry-choice.md) | 已接受 |
| 0100 | [快速记录快捷键：默认改为 `CommandOrControl+Shift+Space`，并允许修改](0100-capture-shortcut-configurable.md) | 已接受 |
| 0101 | [外部 AI 的配置统一为一句话，交给 Agent 自己完成](0101-mcp-config-as-one-sentence.md) | 已接受（有未验证项） |
| 0102 | [桌面工作台与全局问答](0102-desktop-workspace-and-global-assistant.md) | 已接受 |
| 0103 | [编辑器纸面宽度与助手快捷键](0103-editor-width-and-assistant-shortcut.md) | 已接受 |
| 0104 | [助手长任务预算与恢复提示](0104-agent-run-budgets-and-resume-reason.md) | 已接受 |
| 0105 | [内置 AI 未扣费中断的重试与恢复提示](0105-hosted-agent-interruption-recovery.md) | 已接受 |
| 0106 | [长任务的助手额度、上下文和重试](0106-agent-long-run-context-and-retries.md) | 已接受 |
| 0107 | [客户端源码许可与第三方声明](0107-desktop-source-license.md) | 待审 |
| 0081 | [内置 AI 按 2 万 token 消耗 100 积分计费](0081-hosted-ai-token-rate.md) | 已接受 |
| 0082 | [桌面通用助手的工具循环](0082-desktop-agent-loop.md) | 已接受 |
| 0083 | [启用 Deep Agents 与本地任务恢复](0083-deep-agents-runtime-and-checkpoints.md) | 已接受 |
| 0084 | [Agent 批量整理与文档成品](0084-agent-file-batches-and-documents.md) | 已接受 |
| 0085 | [Agent 混合研究和公开数据源](0085-agent-mixed-research-and-market-data.md) | 已接受 |
| 0086 | [统一助手入口与演示文稿预览](0086-unified-assistant-and-presentation-preview.md) | 已接受 |
| 0087 | [PDF 和演示文稿的分页预览、助手成品与引文](0087-multipage-previews-and-agent-output.md) | 已接受 |
| 0088 | [演示文稿滚动与工具调用修正](0088-slide-navigation-and-agent-recovery.md) | 已接受 |
| 0089 | [实际多页 PPT 加载与助手正文导出](0089-pptx-batch-loading-and-text-export.md) | 已接受 |
| 0090 | [助手导出 PowerPoint 与过滤工具标记](0090-agent-pptx-and-tool-markup.md) | 已接受 |
| 0091 | [Deep Agents 保留模型推理和工具执行](0091-agent-reasoning-and-native-tools.md) | 已接受 |

M0-04 的六份 ADR 共享一份可复现证据目录：[`evidence/`](evidence/)，按 `SPK-1` ~ `SPK-6` 分文件，含实测命令、原始输出、版本与许可证、URL 与 HTTP 状态，以及明确列出的未验证项。
