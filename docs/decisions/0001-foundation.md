# 0001 采用单仓库、本地 Markdown、SAG2 检索和共享平台

- 状态：已接受
- 日期：2026-11-14
- 关联：docs/handbook/README.md 中"已拍板的决策"、13-legacy.md

## 背景

旧版知周AI笔记存在以下问题：

- 代码分散：前端 `kepler_web` 和 Electron 壳 `tailingai_desktop-test` 是两个仓库，还有一个独立的旧后端。
- 安全问题严重：主窗口开启了 Node 集成，同时加载第三方统计脚本；Tiptap Pro token 被提交进了 git。
- 数据带不走：笔记存成私有的 `.tnote` 格式（Tiptap JSON）。
- 没有遥测，也没有可靠的商业化：试用和激活都只在客户端判断。
- 没有产品特点：AI 只有基于 gpt-3.5 的写作模板。

## 决定

1. **完全重写**，不做渐进改造。新建 pnpm monorepo `zznote-app`，旧仓库只作为参考，保持只读。
2. **存储**：笔记就是用户目录里的 Markdown 文件，与 Obsidian 兼容；SQLite 索引只是派生数据，可以随时重建。
3. **定位**：本地优先的个人 AI 知识库，加上 MCP 对外开放。
4. **检索**：v3.0 用 SAG2 式的免向量检索（BM25 + 大模型判定 + 查询期多跳扩展），同时预留 `CandidateSource` 接口，以便以后接入向量召回。
5. **平台**：账号、遥测、授权、支付都接入 runjam_web 共享平台，新增产品 `zznote`；客户端从 pasteguana 移植。旧后端冻结。

## 备选方案

- **在旧代码上渐进改造**：业务逻辑很少，安全和结构问题却贯穿全局，渐进改造的成本比重写还高。
- **向量化 RAG**：笔记经常修改，向量方案的重建成本高；云端 embedding 要上传全文，有隐私问题；本地 embedding 会让安装包增加几百 MB。是否最终需要向量，以评测结果为准（08）。
- **自建后端**：重复建设。pasteguana 和 runjam 已经验证了共享平台的账号、计费、授权链路。

## 证据

- 旧代码分析见 13-legacy.md。
- SAG2：arXiv:2610.22588；中文 PoC github.com/alitrack/sag2zh。
- 平台：`../../runjam_web/docs/shared-platform-operations.md`、`../../pasteguana/docs/shared-platform.md`。

## 影响

手册全文以此为前提。M0-04 的技术小实验可能会修正 Tiptap 和分词的具体选型，修正时另写 ADR。
