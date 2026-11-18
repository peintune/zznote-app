# 0073 判定服务（JEV）作为独立的服务类型

- 状态：已接受
- 日期：2026-11-18
- 关联：AI-14、手册 07、手册 08、ADR 0009、ADR 0063

## 背景

问笔记的深度检索要先让模型判定候选段落相关与否（SAG2 的 JEV 环节），再生成回答。此前判定和回答
走同一类服务：`chat/completions` 的聊天模型，靠 `judge_evidence` 预设让它输出 JSON。试用反馈
「问答太慢、不准」。判定每次提问最多串行 4 次，每次 0.2–1.4 万字，是主要耗时。

用户有专用的 JEV 判定模型（`jev-1.14`），希望判定用它，回答继续用 `deepseek-v4.1-flash`。

读 patsnap-poc 的 `server/app/retrieval/reranker.py`（`JevDecisionReranker`）和它的架构文档后确认：
JEV **不是聊天接口**。协议是 `POST {base}/systemone`，只回每个候选一个 0–1 的 `noul` 分数，
没有文字生成，没有 `role`、`sufficient`、`missing`。把它填进现有的「添加服务」，判定请求会打到
`/chat/completions`，网关返回错误后检索静默降级成 BM25，用户会以为 JEV 在工作。

## 决定

1. **服务带 `kind`**：`chat`（缺省，旧配置读取时补成它）或 `systemone`。判定服务强制非流式。
2. **判定服务只能用于 `judge`**。`setRouting` 拒绝把它指给回答、补全、整理；取凭据的回退链也跳过它，
   所以只配了判定服务时回答会明确报「请先配置」，不会被发到打分接口。`hasAiProvider()` 只数聊天服务，
   只配判定服务时问笔记退回纯检索档。
3. **新增 `systemone` 适配器**（`packages/ai/src/systemone.ts`、`apps/desktop/src/main/retrieval/systemone-judge.ts`），
   满足检索层已有的 `JudgeFn`，检索包没有改动。`ask-service` 按判定服务的类型二选一。
4. **角色映射**：分数 ≥ 0.5 记 `answer`，其余 `irrelevant`；**不编造 `bridge`**；`sufficient` 恒为 false，
   `missing` 为空。多跳的种子本来就按分数取（`deep.ts`），不依赖 `bridge`。入选门槛 `budget.threshold`
   在 JEV 下取 0.5（用户指定，与 patsnap-poc 的 `decision_min_score` 一致）。
5. **严格校验响应**：答案的键必须与候选恰好相等，`noul` 必须是 0–1 的有限数，否则整批失败，
   **不补默认分**。一批最多 12 条，超出自己切批并行发。任何一批失败整次判定抛错，由检索层降级并标记
   `degraded`；同一个判定器上第一次失败后熔断。
6. **不内置网关地址**。设置页新建判定服务时地址为空，用户自己填。预设只预填模型名 `jev-1.14`。
7. **新建服务的 id 不再写死 `default`**。原来点「添加服务」保存第二个服务会覆盖第一个并继承它的密钥
   （在 `AiSettings` 层复现过）。现在 id 由类型前缀加序号生成，不与已有 id 重复。
8. **连接测试**（`ai.testProvider`）：只收服务 id，地址与密钥在主进程里配对；只发两条内置的合成样例，
   不含笔记内容；判据不止格式正确，还要求相关样例分数高于无关样例。
9. **已有服务不能改类型**，要换就删除重建：路由表按旧类型放行过它，悄悄换掉会让回答服务变成打分服务。

## 备选方案

- **让用户把 JEV 当聊天服务填进去**：协议不同，不可行，且失败是静默的。
- **在检索层直接支持 JEV**：`packages/retrieval` 按依赖规则必须纯 Node、不依赖 ai，适配层放在 app 层（与
  `ai-judge.ts` 同位置）。
- **本地 Qwen3-Reranker-0.6B**：官方 README 给了替代方案，MuSiQue R@10 为 74.18%，低于 JEV 的 86.61%，
  且要打包推理运行时，本卡不做。
- **给 `systemone` 编造 `bridge`（如把 0.5 至 0.7 的记为 bridge）**：没有依据，会让多跳的停止逻辑
  在一个不存在的信号上运转。

## 证据

- 协议来自 patsnap-poc 的 `reranker.py:208-271` 与 `docs/architecture/semantic-resource-ranking.md`。
- `pnpm test` 137 个文件 1997 条通过。新增 `systemone.test.ts`、`systemone-judge.test.ts`、`ai-providers.test.ts`，
  并扩充 `settings.test.ts`。
- 变异验证：对设置层 7 处、适配器 8 处故意改坏，均有对应测试变红（路由放行、回退链、改类型、按键取分、
  遗漏候选、非流式、旧配置补 `kind`、门槛比较、并行、数量防御、取消优先级、熔断、编造 bridge、
  `sufficient`）。其中「回退链不检查能否承担」一开始没被抓住，补了「磁盘上路由被手改」的用例才变红。
- 真实 Electron 的 E2E `ai14.mjs`：假网关按路径分流，判定请求到 `/systemone`、回答请求到
  `/chat/completions`，密钥各用各的；网关挂了降级且只请求一次；分数越界按失败处理；设置页添加第二个服务
  不覆盖第一个；`ai08`~`ai12` 回归通过。

## 未验证

- **没有对真实的 JEV 服务发过请求。** 所有判定行为都对着假网关验证。网关的响应形状来自 patsnap-poc 的
  文档与测试夹具，不是我实测的。
- **`instructions` 与 `criteria` 的措辞是我改写的，不是接口方验证过的原文。** patsnap-poc 的措辞是
  「判断候选原文是否能支持 business_action 的关键业务动作」，我改成「能否直接或部分直接回答
  business_action 中的问题」。JEV 对这种措辞的效果未知。
- **0.5 门槛未经标定。** patsnap-poc 自己的文档也写明它「未经业务标注样本标定」。
- **评测 CLI 目前只支持假判定器**（`eval-retrieval.ts:107-109`，`--mode deep` 不带 `--stub-judge` 会报错），
  所以无法用 `pnpm eval:retrieval` 对比聊天判定与 JEV 判定的检索质量。
- 速度是否改善未量化。预期是：判定从最多 4 次串行的聊天请求，变成每跳一次（候选超过 12 条时并行）的打分请求，
  不再有 thinking 与 JSON 输出的开销。这是推断，不是测量。

## 影响

- 手册 07：增补「判定服务」一节（已改）。
- 新增 IPC 通道 `ai.testProvider`；`ai.getSettings` 输出与 `ai.saveProvider` 输入多一个 `kind` 字段。
- `ProviderConfig` 多 `kind`，旧配置文件无需迁移，读取时补 `chat`。
- 后续：给评测 CLI 接真实判定器（聊天与 JEV 两种），用合成集对比；用真实 JEV 验证措辞与门槛。
