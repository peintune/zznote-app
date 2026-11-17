# 知周AI笔记 v3（zznote-app）

本地优先的 Markdown 笔记应用，自带 AI 知识库（SAG2 免向量检索）和 MCP Server。

- 需求与设计：[docs/handbook/README.md](docs/handbook/README.md)
- 开发规则（人和 Agent 都要遵守）：[AGENTS.md](AGENTS.md)
- 任务看板：[docs/STATUS.md](docs/STATUS.md)
- 架构决策：[docs/decisions/](docs/decisions/README.md)

> 状态：M0 地基四张卡 + M1 的 CORE-01（笔记库模型）、IDX-01（索引 worker 与 schema）、ED-01（编辑器核心与 Markdown 往返）均已交付、待人工按顺序合并；已能产出未签名的 macOS 安装包。CORE-01 提供多笔记库、路径守卫、原子写与冲突检测、frontmatter 原文保留、双链标签解析与文件监听；IDX-01 提供 SQLite/FTS5 索引、统一分词、Markdown 切块、增量索引与 worker RPC（1 万篇实测 9.9 秒建完）；ED-01 提供 remark 原文切片保真管线（60 个 fixture 逐字节不变）、mdast ↔ Tiptap 双向映射与 LCS 块身份追踪。取舍见 [ADR 0011](docs/decisions/0011-core-01-vault-model.md)、[ADR 0012](docs/decisions/0012-idx-01-index-worker.md) 与 [ADR 0013](docs/decisions/0013-ed-01-editor-core.md)。下一步候选是 RET-01 / UI-01，进度见 [docs/STATUS.md](docs/STATUS.md)。
