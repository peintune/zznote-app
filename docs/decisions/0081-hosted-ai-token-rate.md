# 0081 内置 AI 按 2 万 token 消耗 100 积分计费

2026-11-19 接受，更新 ADR 0078 的 token 费率。

知周内置 AI 每 2 万输入与输出 token 合计消耗 100 积分。1 元对应 100 积分，因此每百万 token 为 50 元，每 token 扣 50 微元（0.005 积分）。每日签到发放 100 积分，积分永久有效。

共享后端 `zznote-credit-pricing.mjs` 向知周的报价与生成接口、Chat Completions 兼容接口提供同一费率。结算按供应商有效用量，校验金额等于输入和输出 token 数之和乘以 50 微元。该费率通过 Edge Function 发布生效。
