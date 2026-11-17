# 0063 AI-10 接入真实判定器：多跳判定要看见已选证据，失败要如实降级

- 状态：已接受
- 日期：2026-11-16
- 任务卡：AI-10（关联 RET-02、AI-03、AI-08）

## 背景

对「问笔记」做审查时发现：RET-02 交付的判定适配器 `retrieval/ai-judge.ts`（`createAiJudge`）
**没有任何调用方**。AI-08 接问笔记时在 `ask-service.ts` 里另写了一个内联判定函数，
它与设计的差别不是风格问题，而是让 SAG2 的核心机制失效：

| 问题 | 内联版的行为 | 后果 |
|---|---|---|
| 不传 `context` | 第 1 跳起，候选是在**没看到已选证据**的情况下判的 | 桥接段只能凭自身判分，多跳退化成多次独立打分 |
| 不传 `missing` | 上一跳判定给出的「还缺什么」被丢掉 | `useMissing` 消融开关形同虚设 |
| 解析失败返回「全相关 + `sufficient: true`」 | 检索在第 0 跳停下，`trace.degraded` 保持 `false` | 用户看不到降级提示，把一次失败的检索当成正常结果 |
| 无 `temperature: 0`，候选只截 300 字 | 判定不可复现，信息比预算少一半 | 同一问题两次问可能得到不同证据 |
| 绕过 `judge_evidence` 预设 | 自己拼了一段 Prompt | 与 golden 测试、`outputSchema` 约束脱节 |

## 决定

### 1. 删掉内联判定，`ask-service.ts` 改用 `createAiJudge`

`createAiJudge` 的依赖从「`credentials()` + 直接调 `generate`」改为注入一个
`generate(messages, { signal, requestOptions })`，生产环境接 `generateText(…, 'judge')`。
这样判定请求走 `AiQueue`，并发上限、排队与取消对它同样生效；直接调 provider 会绕开这些。

### 2. 把已选证据与 `missing` 交给模型，两处用不同的编号

`judge_evidence` 预设升到 v2：新增 `missing` 变量，system 里说明「已选证据写作 `已选n`，候选写作 `[n]`，
`id` 只填候选编号」。两处都写 `[1]` 时，模型回传的 `id` 指向哪一边是含糊的，映射回错误的段落
属于静默错误，所以用不同写法区分。

### 3. 解析失败重试 1 次，仍失败就**抛错**

不返回「全部相关」。抛错后由 `DeepRetriever` 的既有降级路径处理（`judgeBatch` 的 `catch`），
`trace.degraded` 置真，界面显示「本次为快速检索」。这是手册 08 的原有要求，只是内联版没做到。

### 4. 在判定器实例上做熔断

`generate` 失败（网络、鉴权、5xx）说明服务本身不可用，同一次检索里后面的判定几乎必然同样失败，
每次还要等一轮超时。第一次失败后，同一实例的后续调用直接抛同一个错误。

- **一次提问新建一个判定器实例**，熔断状态不会带进下一次提问；
- **只对 `generate` 失败熔断**。输出解析失败是模型的偶发问题，下一批仍应重新请求。

### 5. 先纠正偏差，再做形状检查

`"id": "3"`、`"score": "0.8"`、`"role": "ANSWER"` 在国产模型的输出里很常见。
`checkShape` 会拒绝不在枚举里的 `role`，若先校验后归一，一条 `ANSWER` 就会让**整批**判定失败、
白白重试再降级。所以归一放在校验之前，而不是只把那一条当作不相关。

### 6. 顺带修一个更早就存在的 bug：`ai.ask` 的 trace 过不了出参校验

`ai.ask` 的出参契约是 `.strict()`，`trace.hops[]` 只认 `hop/terms/candidates/added` 四个字段，
而 `DeepRetriever` 的真实 hop 还带 `graphNeighbors`、`judgeCalls`、`missing`。
处理器用 `as IpcOutput<'ai.ask'>` 强转，类型检查看不出来。
E2E 里第一次让 answer 档走真实 Electron 进程时，每次提问都返回
`IPC output is invalid (ai.ask) trace.hops.0: Unrecognized keys`。

按代码推断，这条路径此前从未在真实进程里跑通过：旧代码同样把完整 trace 原样返回，
而 AI-08/AI-09 的 E2E 都只验证了 `search` 档与配置界面，没有让 answer 档走完一次提问。
这是推断，我没有回退旧代码去复现；机制本身由 `ai-judge.test.ts` 里一条用例证明
（真实 trace 直接过契约会失败，经 `contractTrace` 收窄后通过）。

修法是在 `ask-service.ts` 里显式挑字段（`contractTrace`），**不放宽契约**：
判定次数、图谱邻居这类检索内部审计字段不该顺手流到渲染进程。

## 备选方案

- **保留内联版，只补传 `context` 和 `missing`**：不选。要补的东西清单正好等于 `createAiJudge`
  已有的功能，保留两份实现会让下一次改动只改一处。
- **解析失败时偏向「相关」（内联版的做法）**：不选。「多给是噪声、少给可能全错」这个理由对**排序**成立，
  但这里的代价是用户看不见降级。要偏向保守，应当降级到 BM25 保守分并如实标记，这是 `judgeBatch` 已有的路径。
- **放宽 `ai.ask` 的 trace 契约**：不选，理由见上。
- **熔断放进 `AiQueue`**：不选。队列不知道哪些请求属于同一次检索，熔断边界是「一次提问」。

## 证据

- `apps/desktop/tests/ai-judge.test.ts`，20 条。四处故意破坏实现后测试都变红，再还原：
  不传 `missing`（2 条红）、不传已选证据（3 条红）、解析失败改回返回「全相关」（3 条红）、去掉熔断（2 条红）。
- `apps/desktop/tests/e2e/ai10.mjs`（已加入 `test:e2e`）：在真实 Electron 里起假的 OpenAI 兼容服务，
  17 条断言全过，包括：判定请求 `temperature` 为 0；第 2 跳判定请求里有第 1 跳桥接段原文与上一轮 `missing`；
  判定服务返回 500 时 `degraded` 为真、判定请求只发 1 次、界面显示降级提示。
- `pnpm check` 六步全过；`pnpm test` 1638 通过、1 失败（`tests/workspace.test.ts`，
  由工作区里不属于本卡的 `packages/editor/package.json` 未提交改动引起，见下）。

## 影响

- 手册 07：`judge_evidence` 的变量与版本，判定请求走队列。
- 手册 08：JEV 一节补一句「判定失败抛错、由 deep 降级，不得返回全相关」。
- **未验证**：判定器与真实模型一起时的效果。E2E 用的是假服务，只证明接线正确。
  `judge_evidence` v2 的措辞是否让真实模型更会用已选证据，需要 RET-03 用真实模型跑 quick 对 deep 的对比。
- `generateText` 新增可选的 `options`（`signal`、`requestOptions`），原有调用方不受影响。
