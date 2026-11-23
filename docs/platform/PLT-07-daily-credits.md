# 邮箱注册与签到积分开放（PLT-07 / PLT-08）

客户端入口：右上角 AI 助手 → 邮箱登录/注册。首次邮箱验证即注册，登录后无需配置模型即可使用内置 AI；积分与充值在同一个弹窗中。已有自备大模型和 JEV 配置继续保留。

## 两个仓库的交付

- zznote-app：feat/PLT-08-credit-pricing（接续 PLT-07）。
- runjam_web：feat/zznote-credit-pricing（提交 1639a13，接续签到分支 ab6a90b）；新增迁移 20261119000000_zznote_daily_credits.sql，以及鉴权后的 GET /zznote/credits、POST /zznote/credits/checkin。
- 新客户端改为 pasteguana 的 /ai/quote → /ai/generate，复用同一共享模型、账号、充值、预留和结算。没有新的模型 Key 下发给客户端。

## 由人工执行的开放步骤

1. 先核对并合入 PLT-01 的 zznote 产品/托管接口及本次共享后端变更，按共享平台操作文档部署所有别名。只更新桌面包不等于后端能力已开放。
2. 按顺序应用 `20261119000000_zznote_daily_credits.sql` 与 `20261119010000_zznote_credit_pricing.sql`。后一迁移写入用户已确认的规则：每日签到 100 积分、1 元 = 100 积分、永久有效，在 prod/test 启用签到。客户端不能操作策略表或直接增加余额。
3. 内置 AI 的输入与输出 token 合计计费：2 万 token 消耗 100 积分，每 token 扣 50 微元（0.005 积分），两种 token 同价。zznote 服务端固定该价格，保留现有共享模型端点/Key；其他产品的价格不变。无需新增或修改价格 Secrets。
4. 每日按北京时间 00:00 更新，重复领取返回 checkedIn=true、awardedPoints=0。赠送留在原账本永久有效；不运行到期清理。预留是估算上限，完成后按真实 usage 结算；失败释放。
5. ai10 继续走 Waffo 验签回调。¥10 = 1000 积分。新迁移只修正**未启用**历史种子金额，不自动启用支付，不改已启用的商户价格。请核对现有启用 offer 与 Waffo 金额/回调一致；客户端按真实 offer 金额计算所得积分。
6. 使用测试邮箱完成真实验证码登录、签到、发送一次提问、查看扣减和充值到账。AI 配置、商户商品、回调和服务端策略需要分别就绪。没有配置时客户端明确显示未开放，不伪造积分。

本地 Electron 和 PGlite 只验证代码链路；未对生产发信、迁移、配置、赠送、支付或退款做任何操作。生产权限边界见仓库 AGENTS.md §8 与 runjam_web/docs/shared-platform-operations.md。
