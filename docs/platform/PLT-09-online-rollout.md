# PLT-09 在线服务实查与开放交接

2026-11-19 只读核查确认：代理及 Supabase 直连 `/platform/health` 仅列出 pasteguana/musicplus/runjam；`/platform/zznote/catalog` 返回404。数据库中 zznote 产品、签到策略表及签到 RPC 均不存在，最新已应用迁移为 20261018015207。这是当前发送验证码、充值、反馈失败的根因；不是邮箱格式或客户端升级问题。

本地改动已移除激活码整条功能链，修复每日签到入口、默认内置 AI 登录引导、反馈框和持久确认、主进程遥测真实接线。遥测沿用 Pasteguana register/events 协议，仍由用户开启。

## 可审阅的上线材料

服务端仓库：`/Users/hekun/work/code/runjam_web`，分支 `feat/zznote-online-integration`。完整步骤见该仓库 `docs/zznote-online-rollout.md`。

仅按顺序应用以下三份迁移；先核对生产历史，已应用的不重跑：

1. `20261115184658_zznote_product.sql`
2. `20261119000000_zznote_daily_credits.sql`
3. `20261119010000_zznote_credit_pricing.sql`

不执行旧激活码迁移，不使用会混入旧迁移的笼统 db push。之后部署共用 runtime 的 `platform account license webhook` 四入口到 `gwnhrclijjbcdqxmuhgy`。现有 SMTP/模型凭据可复用，无新增必需 Secret。

真实充值还需人工创建、核对并启用 zznote 的 ai10 商品，prod/test 分开配置（¥10/1000积分）。不得借用其他产品的钱包/商品绕过404；不能把打开收银台视为到账。原禁用 Pro 种子金额与注释不一致，本次不启用 Pro offer。

## 就绪检查

在后端运行 `node scripts/check-zznote-online.mjs`：仅检查 health/catalog、无效空邮箱、未登录鉴权及空反馈，不发真实邮件、不写积分、不下订单、不提交反馈。任一失败退出非零。2026-11-19 当前生产结果为 `FAIL zznote deployment`，不能宣称线上已修好。

真实收码、真实支付回调与到账仍需部署/商户配置后验收。本地 Electron 的邮件、模型和支付使用隔离测试服务器，只证明客户端协议、交互与结算展示。

## 执行边界

本仓库 AGENTS.md 第8节规定：“必须由人来做的事（Agent只准备材料，不执行）”包含“生产数据库迁移、Supabase Secrets、Waffo商品和价格配置”。当前材料已经准备好；若产品负责人希望由 Agent 代执行三份生产迁移和四入口部署，需要明确授权覆盖这项限制。Waffo 商品尚无配置时，先让注册/签到/内置AI/反馈/遥测上线，充值保留明确的未开放状态，后续核定商品再启用。


## 2026-11-19 已授权执行

产品负责人明确授权本 Agent 覆盖第8节的人工执行限制，已应用本清单三份迁移并部署四入口。实际迁移历史版本为 20261119063819/20261119063840/20261119063905，分别对应产品、签到、定价；平台入口ACTIVE版本为platform11/account33/license53/webhook26。数据库读回确认策略与权限正确，无旧激活码表。

就绪检查的部署、catalog、邮箱接口校验、账号/积分/签到/AI报价/下单鉴权与空反馈校验均PASS，**仅payment configured失败**，因为未配置商户商品，符合本次授权范围。原三产品catalog仍200且登录/支付均可用；知周loginAvailable与hosted.available为true。未修改Secrets或商户商品，未实际发送用户邮件/读取验证码、提交反馈或遥测、领取积分或付款。真实收信和客户端登录后签到需用户操作验收。

后端部署审计记录提交01762ae，详见runjam_web的docs/zznote-online-rollout.md。先前“未部署/待授权”文字仅描述上线前发现，当前不再存在知周产品路由404阻塞。
