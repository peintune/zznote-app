# ADR 0082 桌面通用助手的工具循环

状态：已接受

## 决策

通用助手使用当前对话模型的 Chat Completions 函数调用。循环将工具结果按调用 ID 送回模型，最多四轮工具调用；超出时安排一轮最终回答。每次提问沿用对话历史、主进程队列和取消机制。内置模型复用平台现有的工具调用接口和账户钱包。

桌面进程提供索引检索、目录查看、Brave Search 和文件操作提案。文件提案绑定到笔记库、会话和回复；确认后应用单项变更并记录完成状态。联网查询仅使用用户当前消息中原样出现的文字，浏览器打开的来源链接必须使用 HTTP 或 HTTPS。

## 取舍

工具数量和会话长度适合在现有队列上直接实现有上限的循环。Deep Agents 提供计划状态、断点、子代理与文件系统中间件，适合需要持久任务和恢复能力的场景。当前循环复用桌面应用的路径检查、对话和文件操作界面。 [Deep Agents 文档](https://docs.langchain.com/oss/javascript/deepagents/overview)

Brave Search 提供检索摘要，天气和行情是否可答取决于摘要的数据日期和内容。客户端接受系统安全存储中的用户密钥，也接受主进程环境变量 `ZZNOTE_BRAVE_SEARCH_API_KEY`。 [Brave Search API](https://api-dashboard.search.brave.com/documentation/guides/authentication)
