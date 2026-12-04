# 12 路线图与任务卡

## 里程碑

| 里程碑 | 目标 | 预计周期 | 可以并行的方向 |
|---|---|---|---|
| **M0 地基** | 新仓库、安全基线、CI、关键技术小实验 | 1 周 | — |
| **M1 能记笔记** | 笔记库、索引、编辑器核心、文件树、快速搜索 | 3 周 | 存储 ∥ 编辑器 |
| **M2 能装东西** | 多文件类型预览、导入、导出、旧版 tnote 迁移 | 3 周 | 预览 ∥ 导入 ∥ 导出 |
| **M3 能卖** | runjam_web 接入 zznote、账号、遥测、Pro、支付、旧激活码兑换 | 2 周（可以和 M1、M2 并行） | 平台 |
| **M4 有 AI** | AI 调用层、编辑器 AI、SAG2 深度检索、问笔记、MCP、AI 整理 | 4 周 | 调用层 → 检索 ∥ MCP |
| **M5 发布 v3.0** | 签名公证、旧用户升级通道、官网和协议、Beta 测试 | 2 周 | — |

依赖关系：

- M0 完成后，M1、M3 可以开始。
- M1 的 CORE 和 IDX 完成后，M2、M4 的检索部分可以开始。
- M4 的 MCP 依赖 RET-01。
- M5 依赖其他所有里程碑。

## 任务卡格式

每张卡都包含：**ID / 标题 / 依赖 / 范围（允许改的包）/ 参考章节 / 交付物 / 验收标准**。完成标准（DoD）见 02。

---

## M0 地基

**M0-01 创建单仓库骨架**
- 依赖：无。范围：新仓库 `zznote-app` 全部。参考：01、02、根目录 AGENTS.md
- 交付：
  - pnpm workspace，包含 01 里所有包（先放空实现和导出）。
  - TypeScript、ESLint、Prettier、Vitest 配置；`pnpm check`、`pnpm test`、`pnpm dev` 命令。
  - 依赖方向检查（dependency-cruiser）、gitleaks。
  - （已完成：`docs/handbook`、`AGENTS.md`、`CLAUDE.md`、`docs/STATUS.md`、`docs/decisions/0001` 已就位，只需补充命令说明使其与实际一致）
- 验收：
  - 克隆后执行 `pnpm i && pnpm check && pnpm test` 全部通过。
  - 故意让 `core` import `retrieval`，`pnpm check` 会报错。

**M0-02 Electron 壳与安全基线**
- 依赖：M0-01。范围：`apps/desktop`、`packages/shared`。参考：01
- 交付：
  - 主窗口（无边框标题栏、记住窗口位置）。
  - 类型化 IPC 框架：zod 契约 → preload 生成 `window.zz`。
  - `zznote-file://` 协议，带路径守卫。
  - CSP，拦截导航和新窗口，外链白名单。
  - electron-log。
  - 单实例运行。
  - 托盘（mac 用 template 图标）。
- 验收：
  - 端到端测试里 `window.require`、`window.process`、`window.ipcRenderer` 都是 `undefined`。
  - IPC 入参不合法时返回 `ZZ_INVALID_INPUT`。
  - 协议访问 `../` 越界路径时返回 403。

**M0-03 CI 与打包安全**
- 依赖：M0-02。范围：`.github/`、`scripts/`、`apps/desktop/electron-builder.json`。参考：11
- 交付：
  - 从 pasteguana 移植 `build.yml`、`package-security.cjs`、`release.sh`、`prepare-release.cjs`，并改成适合本项目的版本。
  - 先能产出未签名的 macOS arm64/x64 与 Windows x64 安装包。
- 验收：
  - PR 触发 CI，跑 check 和 test。
  - 在 asar 里放一个假私钥，构建会失败。

**M0-04 技术小实验（每项产出一份 ADR）**
- 依赖：M0-02。范围：`spikes/`（完成后删除）、`docs/decisions/`
  - SPK-1：Electron 主进程和 worker 里，`Intl.Segmenter('zh',{granularity:'word'})` 的分词质量。对比 jieba-wasm，选定方案（03）。
  - SPK-2：`@tiptap/markdown` 能否做到块级原文保留。不能的话，验证自写 remark 管线的方案（04）。
  - SPK-3：Tiptap 3 的 mathematics、details、table-of-contents、file-handler、drag-handle、emoji 扩展是不是 MIT 开源、能否直接从 npm 安装（04）。
  - SPK-4：`node:sqlite` 的 FTS5（unicode61、trigram、contentless 表）在 Electron 44 主进程和 worker 里是否可用（03）。
  - SPK-5：精读 SAG2 论文和官方实现，核对 08 里的算法细节，写出差异清单。
  - SPK-6：`--mcp` 参数和 `ELECTRON_RUN_AS_NODE` 两种 MCP 启动方式的可行性（09）。
- 验收：6 份 ADR，每份都有结论、证据（代码片段或截图）、对手册的修改建议。

## M1 能记笔记

**CORE-01 笔记库模型与文件操作**
- 依赖：M0-02。范围：`packages/core`、`apps/desktop/src/main/vault*`。参考：03
- 交付：
  - 打开、新建、关闭笔记库，支持多个笔记库。
  - `resolveInVault` 路径守卫。
  - 原子写入和外部修改冲突检测。
  - 文件的增删改查、移动、回收站。
  - frontmatter 读写（不认识的字段原样保留）。
  - 双链和标签解析。
  - chokidar 文件监听。
- 验收：
  - 路径穿越和符号链接逃逸都被拒绝（有测试）。
  - 外部修改文件后，在编辑器里保存会提示冲突。
  - 写入过程中被 kill 也不会产生半截文件。

**CORE-02 重命名时自动更新引用**
- 依赖：CORE-01、IDX-01。参考：03
- 验收：
  - 重命名 A.md 后，所有 `[[A]]`、`[[A|x]]`、`[[A#h]]`、`![[A]]`、`](A.md)` 都会更新。
  - 修改前显示变更清单；可以撤销。

**IDX-01 索引 worker 与 schema**
- 依赖：CORE-01、M0-04（SPK-1、SPK-4）。范围：`packages/index`、`apps/desktop/src/workers`。参考：03、08
- 交付：
  - worker RPC（参照 pasteguana 的 history-worker）。
  - schema 和版本号，版本不一致时删库重建。
  - 统一的分词函数 `segment()`。
  - Markdown 切块。
  - `term_df` 表的维护。
  - 增量索引，首次建索引时显示进度。
- 验收：
  - 1 万篇样例笔记，60 秒内建完索引（M1 Mac）。
  - 修改一篇笔记后，1 秒内能搜到新内容。
  - 删掉 `index.sqlite` 后能自动重建。

**RET-01 快速搜索**
- 依赖：IDX-01。范围：`packages/retrieval`、renderer 里的搜索界面。参考：08
- 交付：
  - OR 语义的 BM25 检索，三列分别加权，带加分项。
  - 文件名用 trigram 模糊搜索。
  - `Cmd+P` 快速打开、`Cmd+Shift+F` 全文搜索面板，结果显示片段并高亮。
- 验收：
  - 1 万篇笔记时 p95 低于 50ms。
  - 中文长句查询能查到结果。
  - 子串 "eact" 能命中 "React.md"。

**ED-01 编辑器核心与 Markdown 往返**
- 依赖：M0-04（SPK-2、SPK-3）。范围：`packages/editor`。参考：04
- 交付：
  - Tiptap 3 编辑器，支持 04 里全部"基础块"和"行内"语法。
  - Markdown 解析和序列化，块级保留原文。
  - 50 个以上往返测试样例。
- 验收：
  - 全部样例"打开 → 不编辑 → 保存"逐字节不变。
  - 只编辑某一块时，diff 只包含这一块。

**ED-02 源码模式、分栏、大纲、查找替换**
- 依赖：ED-01。参考：04
- 验收：源码模式和所见即所得之间切换，光标位置大致保留；查找替换支持正则。

**ED-03 图片完整支持**
- 依赖：ED-01、CORE-01。参考：04 中图片一节
- 验收：
  - 粘贴截图、拖入文件、粘贴网络图片 URL 都能保存到附件目录，并用相对路径引用。
  - 拖拽缩放后写成 `|宽度` 语法，重新打开后宽度保留。
  - 灯箱、右键菜单、重命名同步引用、清理未引用附件都可用。
  - HEIC 在 macOS 上能转换。

**ED-04 命令菜单、块拖拽、悬浮工具栏、提示块、数学公式、Mermaid、脚注**
- 依赖：ED-01。参考：04

**ED-05 双链、标签、反链面板、属性面板**
- 依赖：ED-01、IDX-01。参考：04
- 验收：`[[` 联想时间低于 100ms；反链面板包括"提到但没链接"的部分。

**ED-06 模板、每日笔记、快速记录窗口、历史版本**
- 依赖：ED-01、CORE-01。参考：03、04

**UI-01 应用外壳**
- 依赖：M0-02。范围：renderer
- 交付：
  - 布局：笔记库切换、文件树、多标签页、右侧面板区。
  - 欢迎和引导页。
  - 设置页框架。
  - 主题（浅色、深色、跟随系统）。
  - i18n 框架。
  - 设计 token 参照 pasteguana 的 DESIGN.md 写法，建 `docs/DESIGN.md`。

**UI-02 文件树**
- 依赖：UI-01、CORE-01。参考：05

## M2 能装东西

**PV-01 查看器框架与基础查看器**：文本、代码、CSV、图片、音视频、兜底查看器。参考 05。
**PV-02 HTML 安全预览**：两种模式，以及 05 里列出的 5 条必须的安全测试。
**PV-03 PDF、Word、Excel、PPT 查看器**，以及对应的 `extractText`，接入索引。
**IMP-01 导入框架与向导界面**：scan、run、报告，防 zip 炸弹。参考 06。
**IMP-02 导入器 markdown/obsidian、html、docx、pdf**（每个都要有 fixture 和测试）。
**IMP-03 导入器 tnote**：旧版迁移（03）。验收：用旧版真实的 `.tnote` 样例转换，字数差异不超过 2%，图片被下载到本地。
**IMP-04 导入器 notion、enex**（Pro）。
**IMP-05 网页剪藏**：单篇和批量，包括微信公众号图片的处理。
**IMP-06 语雀、飞书、有道**：先调研导出格式，写 ADR，再实现。
**EXP-01 导出 Markdown zip、HTML、PDF（printToPDF）、长图**。
**EXP-02 导出 Word 和批量导出**（Pro）。

## M3 能卖（可以和 M1、M2 并行）

**PLT-01 runjam_web 新增 zznote 产品**（在 runjam_web 仓库开 PR）
- 参考：10 中"runjam_web 侧改动"
- 验收：
  - 本地 Supabase 上跑通 smoke 测试：遥测注册、事件上报、反馈、邮箱验证码登录、测试环境下单、签发本机授权。
  - 提交生产操作清单，由人工执行。

**PLT-02 客户端 packages/platform 移植**
- 依赖：PLT-01（可以先用 mock 服务端开发）。参考：10
- 验收：
  - pasteguana 对应模块的测试全部移植过来并通过。
  - 机器指纹前缀是 `zznote.machine.v1`。
  - 遥测关闭后队列被清空（有测试）。

**PLT-03 账号、购买、Pro 的界面和 `can()`/`<ProGate>`**
- 验收：
  - 端到端测试用 mock 支付走完"免费 → 购买 → Pro 生效 → 退款 → Pro 失效"的流程。

**PLT-04 旧激活码兑换**
- 参考：10 中"旧用户迁移"
- 包括服务端 `/legacy/redeem`、导入脚本（人工执行）、客户端界面和检测旧版数据。

**PLT-05 遥测埋点**
- 按 10 的事件白名单埋点。
- 加一个测试：遍历所有事件的 payload，确认不含正文和路径字段。

## M4 有 AI

**AI-01 packages/ai 移植**：provider（增加 tools 支持）、endpoint、thinking、errors、settings（多个 provider，按用途分配模型）、tasks。参考 07。
**AI-02 托管 AI 路由**：在 runjam_web 新增 `/platform/zznote/ai/chat/completions`，加客户端接入、余额显示、充值引导。
**AI-03 Prompt 注册表与内置预设**，加 golden 测试。
**AI-04 编辑器 AI**：选中文字后的操作（以 diff 预览）、写作模板、Tab 补全（用 Decoration 实现）。参考 04。
**RET-02 SAG2 深度检索**
- 依赖：RET-01、AI-01、SPK-5。参考：08
- 交付：
  - deep 算法，包括批量 JEV 判定、图谱扩展、降级路径、trace 审计记录。
  - `CandidateSource` 插件接口。
- 验收：在中文合成多跳评测集上，Recall@5 比 quick 基线高 30 个百分点以上；近义词题不能退步；p95 低于 15s。
**RET-03 评测集与评测脚本**（`eval/retrieval`）：合成多跳集，加上真实笔记标注集的标注工具（可以和 RET-02 并行，最好先做）。
**AI-05 问笔记面板**：范围选择、带引用的回答（点击跳转到具体行）、证据不足时拒答、展示检索过程、对话保存为笔记。
**MCP-01 MCP Server（只读）**：09 里所有读工具、resources、范围白名单、设置页、一键复制配置、调用日志。验收：在 Claude Desktop 和 Claude Code 里实际调用成功，附截图。
**MCP-02 MCP 写工具与写入确认**（Pro）。
**AI-06 AI 整理**：标签建议、相关笔记、摘要、收集箱归档（所有修改都要用户确认）、`ai_jobs` 后台队列。

## M5 发布 v3.0

**REL-01 签名与公证接入 CI**（证书由人工提供）。
**REL-02 旧版升级通道**：在 OSS 上放 latest.yml 和新版安装包；验证 Windows 上 ia32 到 x64 的覆盖安装，不行就发 2.x 的引导版本（11）。
**REL-03 官网下载页、隐私政策、用户协议、更新日志**（文字内容由人工审定）。
**REL-04 Beta**：内测 20–50 人，看遥测仪表盘，修复问题，再正式发布。

## 以后的版本（v3.1 及以后，暂不派发）

关系图谱、PDF 标注、图片 OCR、音频转写、epub、Excalidraw 白板、每周回顾、pasteguana 联动（`zznote://capture`）、MCP HTTP 传输、可选的向量召回插件（视评测结果而定）、官方同步（订阅制）、英文界面。

## 用户追加任务

**PLT-06 AI 钱包与充值**（PLT-01~03、AI-02、UI-08 之后）：范围为 packages/platform、packages/shared、apps/desktop。参照 pasteguana 的充值流程，为现有平台补齐客户端钱包、套餐、收银台与到账状态；不修改生产配置。

验收：未登录明确引导；目录无商品不显示虚构套餐；金额以平台微元展示；下单复查可用性与支付域名；浏览器打开不等于到账；只读轮询有超时且可手动刷新；可重开现有订单；明细只公开时间/类型/金额；离线标记旧余额；切账号废弃旧响应；内置 AI 经用户显式选择后使用当前主进程会话；单测、Electron 与全仓检查通过。


**PLT-07 AI 注册引导与每日签到积分**（PLT-06 之后）：范围 packages/ai、platform、shared、apps/desktop，另在 runjam_web 独立分支增加签到。验收：AI 入口邮箱注册/登录；无模型配置即可使用内置服务；默认不覆盖 BYOK/JEV；签到由服务端账号/日期幂等记账并可用于 AI；积分不足引导签到/充值；收费流式输出以结算收据为准；匿名/跨产品/客户端金额作弊被拒绝；单测与完整新用户 Electron 流程通过。生产配置/迁移仍由人工执行。


**PLT-08 签到及 token 积分定价**（PLT-07 之后）：落实用户确认的每日 100 积分、每元 100 积分、永久有效、合计 20 万输入输出 token 扣 100 积分。范围 apps/desktop、共享后端独立分支。验收：产品专属费率、有效 usage 精确扣费、两条内置接口一致、其他产品不变、永久签到、界面展示和新用户/充值流程验证；生产仍由人工执行。

**UI-12 桌面图标、笔记工作台与全局问答**（依赖 UI-01、UI-02、UI-07、UI-08、ED-08）。范围包括 apps/desktop、packages/shared 的窗口契约和构建验证。验收涵盖品牌图标、简化编辑器和设置入口、安全批量关闭、文件树定位、石墨琥珀深色默认、收集箱快捷键提示及独立 AI 问答窗口。

**AI-17 助手长任务预算与恢复提示**（依赖 AI-15、RET-02，参考 07 与 ADR 0083）。范围包括 apps/desktop、packages/shared 的会话契约和 packages/ai 的托管错误分类。验收涵盖独立的助手与判定预算、判定用尽后的检索降级、已保存的暂停原因、最终轮的文档成品交付，以及明确未扣费的托管中断限次重试。

**REL-05 开源发布资料与安全审查**（依赖 M0-03、REL-01、UI-12）。复核客户端历史和已部署托管服务的安全边界，准备许可、第三方声明和双语 README。公开文档采用演示笔记库截图，架构与 SAG2 图按实际实现绘制。未修复的安全发现通过私密渠道交接。
