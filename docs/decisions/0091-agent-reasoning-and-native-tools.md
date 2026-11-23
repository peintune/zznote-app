# 0091 Deep Agents 保留模型推理和工具执行

- 状态：已接受
- 日期：2026-11-20
- 关联：ADR 0083、0089、0090 与手册 07

工具响应异常时，Agent 在本轮预算内用同一图状态修正结构化调用。模型自行决定检索、读取、撰写、渲染和验证的顺序。成品来自模型实际发起的导出工具调用。Deep Agents 默认文件工具已在模型配置中排除，文件操作经过桌面应用的笔记库范围校验。

适配的自配 DeepSeek 模型启用思考模式。流式和非流式适配器都保留 `reasoning_content`，由活跃的 Agent 检查点保管并传给同一任务后续工具轮次。界面展示回答、计划和成品状态。 [DeepSeek 思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)

`inspect_document` 读取本次任务成品的实际文件字节。PowerPoint 检查返回页数和页面标题，模型可以据此修订。
