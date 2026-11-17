# 0048 AI-02 托管 AI 路由：token 不落盘、hosted 是保留 id、计费不自动重试

- 状态：已接受
- 日期：2026-11-15
- 任务卡：AI-02（依赖 AI-01、PLT-01）

## 背景

手册 12：AI-02 = 「`/platform/zznote/ai/chat/completions`，客户端接入、余额显示、充值引导」。服务端部分已随 PLT-01 完成（runjam_web 的 handler 对 zznote 开放 chatCompletion，走 runjam 同一 reserve→settle 计费）。本卡做客户端接入。

## 决定

### 1. 托管 provider **不进密钥库**

BYOK 的密钥是长期有效的 API Key，加密存盘合理。托管的鉴权是**平台会话 token**（30 天过期、登出即吊销）——把 token 当密钥存盘，登出后它仍会被读出来用。

所以 `credentials(purpose, hostedToken?)` 的 token 由调用方**每次调用时传入**（`account-service` 的会话），托管分支完全绕过密钥库。

### 2. `hosted` 是保留 provider id

- 用户创建 provider 时 id 为 `hosted` 会被拒绝（`validateProvider` 抛错）——否则「路由表指向 hosted」到底是用户的还是平台的会变玄学；
- `setRouting` 允许把用途指向 `hosted`（它不在 providers 表里，原有的「指向不存在的服务」校验为它开了白名单）；
- 托管的 service 参数固定（`HOSTED_SERVICE`）：端点是平台路由、模型名用占位符（不显示真实模型，防探测）、超时 115s（服务端整体请求 110s 上限 + 握手余量）。

### 3. **计费场景不自动重试**（AI-01 遗留问题的答案）

托管路由按量扣费。自动重试（哪怕只对 429/5xx）会重复扣费——服务端的 reserve→settle 幂等按请求算，客户端重发就是新请求。

错误直接给用户，`describeHostedError` 归一成四类：`balance`（引导充值）/ `auth`（引导登录）/ `network`（可稍后重试）/ `other`。

### 4. `generate` 层不用改

`AiService` + Bearer key 的抽象已经够用（托管就是「端点固定 + key 是会话 token」的一种 provider）。这是 AI-01 设计正确的验证：调用层不含业务语义，新来源只是新配置。

## 验证

- `pnpm check` 六步全过
- `packages/ai/tests/hosted.test.ts` 9 条：保留 id 拒绝、凭据解析（固定服务 + 传入 token）、无 token 报「需要登录」、hosted 路由不被「不存在的服务」拦截、**token 不出现在 public() 快照**、错误归一三类。

## 遗留

- **主进程接线**：AI 队列取凭据时要把 `account-service` 的会话 token 传给 `credentials()`——`AiQueue` 在 `apps/desktop`，接线处是 `credentials` 的调用方，属界面侧（设置页的「内置 AI」选项、余额显示、充值按钮）。
- **余额/充值界面**：`PlatformClient.balance()` 已对齐（PLT-01），界面展示与「余额不足→充值」跳转未做。
- **端到端验证**：服务端部署后用真实 token 走一次 `/ai/chat/completions`（需要生产环境，操作清单第 5-6 步之后）。
- **流式计费指标**：服务端回 `usage`（含 `chargedMicros`）时 `onUsage` 能拿到，但界面展示未做。
