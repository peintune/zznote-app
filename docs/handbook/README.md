# 知周AI笔记（zznote）重构开发手册

> 版本：v1.0（2026-11-14） · 面向：负责实现的开发 Agent 和人类开发者
> 这份手册是**唯一需求来源**。手册和旧代码冲突时，以手册为准；手册没写到的地方，按"最小、安全、可测试"的原则自己决定，并把决定记进 `docs/decisions/`。

## 一句话目标

把现在分散在两个仓库、没有遥测和商业化、AI 能力过时的"知周AI笔记"，重构成一个**单仓库、本地优先、基于 Markdown 文件、自带 AI 知识库（SAG2 免向量检索）并通过 MCP 对外开放**的桌面笔记软件。遥测、账号和商业化接入 runjam_web 的共享平台，客户端代码复用 pasteguana。

## 阅读顺序

| 文件 | 内容 | 谁必须读 |
|---|---|---|
| [00-product.md](00-product.md) | 定位、用户、范围、非目标、定价 | 所有人 |
| [01-architecture.md](01-architecture.md) | 仓库结构、技术栈、进程模型、IPC、安全基线 | 所有人 |
| [02-conventions.md](02-conventions.md) | 编码规范、测试、提交、完成标准（DoD）、Agent 工作方式 | 所有人 |
| [03-storage.md](03-storage.md) | 笔记库目录、Markdown 格式、索引库、文件监听、旧数据迁移 | 存储/核心 |
| [04-editor.md](04-editor.md) | 编辑器：Markdown、图片、块、双链、AI 内联 | 编辑器 |
| [05-file-types.md](05-file-types.md) | 多文件类型支持、HTML 安全预览 | 预览 |
| [06-import-export.md](06-import-export.md) | 导入（Obsidian/Notion/印象/语雀/Word/网页…）与导出 | 导入导出 |
| [07-ai.md](07-ai.md) | AI 调用层、AI 功能、Prompt 管理、计费 | AI |
| [08-retrieval-sag2.md](08-retrieval-sag2.md) | 知识库检索：SAG2 免向量方案 | AI/检索 |
| [09-mcp.md](09-mcp.md) | MCP Server：让外部 Agent 读写笔记 | AI/检索 |
| [10-platform.md](10-platform.md) | 账号、遥测、授权、支付、旧激活码迁移 | 平台 |
| [11-release.md](11-release.md) | 构建、签名、CI、发布、更新 | 发布 |
| [12-roadmap.md](12-roadmap.md) | 里程碑与**任务卡**（直接派给 Agent） | 所有人 |
| [13-legacy.md](13-legacy.md) | 旧代码盘点：保留什么、丢掉什么、已知安全事故 | 迁移相关 |
| [../../AGENTS.md](../../AGENTS.md) | 仓库根目录 Agent 总规则 | 所有人 |
| [../STATUS.md](../STATUS.md) | 任务看板：认领、进度、交接 | 所有人 |

## 相关路径（本机）

| 路径 | 说明 |
|---|---|
| `/Users/hekun/work/code/zznote/kepler_web` | 旧前端（Vue3 + Tiptap2），**只读参考** |
| `/Users/hekun/work/code/zznote/tailingai_desktop-test` | 旧 Electron 壳，**只读参考** |
| `/Users/hekun/work/code/zznote/zznote-app` | **新单仓库（本仓库）**，手册在 `docs/handbook/` |
| `/Users/hekun/work/code/pasteguana` | 遥测、账号、AI、发布的**复用来源** |
| `/Users/hekun/work/code/runjam_web` | 共享平台后端（Supabase Edge + Postgres），需要新增 `zznote` 产品 |

## 怎么派活给 Agent

1. 从 [12-roadmap.md](12-roadmap.md) 挑一张任务卡，前置依赖必须已经完成。
2. 给 Agent 的提示词模板：

   ```
   你在 /Users/hekun/work/code/zznote/zznote-app 仓库工作。
   先读 AGENTS.md，再读 docs/handbook/README.md、01-architecture.md、02-conventions.md，
   然后读任务卡 <ID> 引用的章节。完成任务卡 <ID>，满足它的全部验收标准。
   不要改任务卡范围以外的模块；有设计分歧时写进 docs/decisions/ 并在总结里说明。
   完成后运行 pnpm check && pnpm test，把结果贴在总结里。
   ```
3. 一张卡对应一个分支、一个 PR。合并前人工确认验收项。

## 已拍板的决策（2026-11-14）

1. 合并成一个仓库（pnpm monorepo），见 01。
2. 遥测和商业化接入 runjam_web 共享平台，客户端照搬 pasteguana 的模块，见 10。
3. AI 定位是"知识库 + MCP"，见 07/08/09。
4. 检索**优先用 SAG2 免向量方案**（BM25 + 大模型判定 + 查询期扩展），同时预留向量检索接口，评测证明有必要时再加，见 08。
5. 笔记用 Markdown 文件存储，加强编辑能力，见 03/04。
6. 支持多种文件类型（含 HTML 安全预览），见 05。
7. 支持多种来源导入，见 06。
8. 旧后端（chatgpt.taigoodai.com）冻结，不再加新功能，只保留给旧激活码兑换，见 10。
