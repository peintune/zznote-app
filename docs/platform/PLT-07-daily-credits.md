# 邮箱注册与签到积分开放（PLT-07）

客户端入口：右上角 AI 助手 → 邮箱登录/注册。首次邮箱验证即注册，登录后无需配置模型即可使用内置 AI；积分与充值在同一个弹窗中。已有自备大模型和 JEV 配置继续保留。

## 两个仓库的交付

- zznote-app：feat/PLT-07-ai-onboarding-credits。
- runjam_web：feat/zznote-ai-daily-credits（基于已有 feat/zznote-product）；提交 ab6a90b；新增迁移 20261119000000_zznote_daily_credits.sql，以及鉴权后的 GET /zznote/credits、POST /zznote/credits/checkin。
- 新客户端改为 pasteguana 的 /ai/quote → /ai/generate，复用同一共享模型、账号、充值、预留和结算。没有新的模型 Key 下发给客户端。

## 由人工执行的开放步骤

1. 先核对并合入 PLT-01 的 zznote 产品/托管接口及本次共享后端变更，按共享平台操作文档部署所有别名。只更新桌面包不等于后端能力已开放。
2. 应用新迁移。迁移创建策略表，不自动设定每日奖励与兑换比例。服务端角色独占读写与 RPC，客户端不能操作表。
3. 确认每日赠送数和「1 元对应多少积分」。策略字段为 product_id='zznote'、environment='test'/'prod'、points_per_yuan、daily_points、enabled。比例要求是 1,000,000 的正因数（最大 1,000,000），保障整数微元能够准确记账；每日奖励范围 1–1,000,000。先在 test 环境配置并验证，再开启 prod。
4. 每日按北京时间 00:00 更新，重复领取返回 checkedIn=true、awardedPoints=0。客户端不能提交日期、金额或 user id。当前按永久账本积分处理；若要求到期，先设计赠送批次与扣减规则。
5. 继续使用 ai10 充值与既有 Waffo 验签回调。核对 1 元 = 1,000,000 微元及真实商品价格（PLT-06 已记录历史迁移的名称/金额不一致）。不要把本地夹具中的 1000 积分/元、100 积分/日直接当作正式配置。
6. 使用测试邮箱完成真实验证码登录、签到、发送一次提问、查看扣减和充值到账。AI 配置、商户商品、回调和服务端策略需要分别就绪。没有配置时客户端明确显示未开放，不伪造积分。

本地 Electron 和 PGlite 只验证代码链路；未对生产发信、迁移、配置、赠送、支付或退款做任何操作。生产权限边界见仓库 AGENTS.md §8 与 runjam_web/docs/shared-platform-operations.md。
