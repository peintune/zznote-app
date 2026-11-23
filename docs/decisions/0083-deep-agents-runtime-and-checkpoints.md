# ADR 0083 启用 Deep Agents 与本地任务恢复

状态：已接受

## 引擎

通用助手由 TypeScript Deep Agents SDK 执行，使用 LangGraph 的工具调度和任务计划。依赖锁定在桌面包，模型适配现有 `AiQueue`，继续使用内置托管的 Chat Completions 接口。下发的工具包括 SDK 的计划工具、知识库检索、公开搜索、目录浏览和已有文件提案。模型在同一次响应中请求多个工具时，保留每个调用标识，顺序执行本地工具以保持引用编号稳定。

深度检索和原有「问笔记」共用 SAG2 入口。选择了 JEV 时走专用判定服务，其他配置使用当前聊天判定路由。联网查询继续使用 Brave Search，并从当前问题取公开查询词。

## 状态

SQLite 会话库增加待完成任务记录。任务含原问题、笔记范围、模型与账号绑定和 LangGraph 检查点。应用可从已有 checkpoint 恢复，完成后在同一事务追加会话消息并清理未完成记录。会话删除时一并清理任务。断点保留已完成步骤和工具来源，任务继续使用启动时的账号和模型。

检查点用 LangGraph `MemorySaver` 管理单次任务在内存中的状态和 pending writes，快照经 SQLite 提交。选用现有 `node:sqlite`，降低 Electron 安装包的原生依赖成本。快照上限为 8 MiB，版本号随 SDK 持久化格式一起维护。 [LangGraph 持久化](https://docs.langchain.com/oss/javascript/langgraph/persistence)
