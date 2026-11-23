# 10 平台：账号、遥测、授权、支付

## 总体方案

- **后端**：复用 `/Users/hekun/work/code/runjam_web` 的共享平台（Supabase Edge Function `platform`，加上 `platform_*` 表）。新增产品 id：**`zznote`**。
- **客户端**：照搬 pasteguana 的 `lib/*` 模块，放进 `packages/platform/`。
- **旧后端** `chatgpt.taigoodai.com`：冻结。只做一件事：为旧激活码兑换提供核验数据（见下文"旧用户迁移"）。新版客户端**不调用**旧后端的任何笔记或 AI 接口。

## runjam_web 侧改动（单独开 PR，任务卡 PLT-01）

先读 runjam_web 的 `docs/shared-platform-operations.md` 和 AGENTS.md。已知包含产品列表或产品配置、需要改的地方：

- `supabase/migrations/`：新增迁移，在 `platform_products` 插入 `zznote`（机器指纹格式、授权格式参照 pasteguana）；配置 offers/SKU（Pro 买断、AI 充值包）。
- `supabase/functions/platform/_shared/`：`handler.mjs`、`identity.mjs`、`device-license.mjs`、`billing.mjs`、`ingest.mjs` 里按产品区分的分支或白名单。
- `lib/platform/server.ts`、`lib/platform/legacy-forward.mjs`、`supabase/functions/_shared/platform-compat.mjs`。
- `clients/platform-client.mjs` 和 `.d.mts`：`products` 集合里加上 `zznote`，然后运行 `npm run sync:clients`。
- 托管 AI 路由：`POST /platform/zznote/ai/chat/completions`，参照 runjam 的实现（reserve → settle/release）。Secrets 用 `ZZNOTE_` 前缀。
- Waffo 后台新建商品，**由人工操作**。
- `scripts/smoke-edge-clients.mjs` 和 `check-live-billing.mjs` 加上 zznote。
- **生产迁移、Secrets、Waffo 配置都由人工执行**；Agent 只提交代码和操作清单。

## 客户端模块（packages/platform）

| 来源（pasteguana） | 新位置 | 改动要点 |
|---|---|---|
| `lib/platform-client.js` | `client.ts`（或者直接用 runjam_web 同步过来的 `platform-client.mjs`） | 产品名改成 `zznote`；地址放进配置 |
| `lib/platform-reporting.js` | `reporting.ts` | 照搬：安装 UUID、本地队列（最多 100 条、指数退避、最长 15 分钟）、白名单字段、关闭后清空队列 |
| `lib/account.js` | `account.ts` | 邮箱 6 位验证码登录、safeStorage 存会话、transport 地址校验改成 zznote 的 |
| `lib/machine-identity.js` | `machine-identity.ts` | 指纹前缀改成 `zznote.machine.v1`；**原始机器 ID 不上传**（旧版直接上传了 machineId，见 13） |
| `lib/device-pro.js` | `device-pro.ts` | 去掉写死的 `product==="pasteguana"`；用 Ed25519 公钥离线验签（公钥放 `config.release.json`） |
| `lib/entitlements.js` | `entitlements.ts` | 重新定义额度（见下文） |
| `lib/payment-url.js` | `payment-url.ts` | 照搬：只允许跳转到 Waffo 收银台域名 |
| `ui/account.js`、`ui/support-settings.js` | renderer 里的 Vue 组件 | 按新设计重写，逻辑参照 |
| `scripts/prepare-release.cjs`、`config.release.json` | `scripts/` | 照搬 |

主进程持有全部平台逻辑；renderer 只通过 `window.zz.platform.*` 拿状态，调用登录、购买、反馈等动作。

## 额度定义（entitlements.ts）

```ts
export const PLANS = {
  free: { deepSearchPerDay: 10, mcpWrite: false, customPresets: 3, historyVersions: 3,
          importers: ['markdown','tnote','html','docx','pdf','web:single'], aiOrganize: false, exportDocx: false },
  pro:  { deepSearchPerDay: Infinity, mcpWrite: true, customPresets: Infinity, historyVersions: 100,
          importers: 'all', aiOrganize: true, exportDocx: true },
} as const;
```

- 额度检查集中在 `can(feature)`。界面统一用 `<ProGate feature=...>` 组件提示升级。
- **Pro 判断以本机 Ed25519 授权为准**（离线可用）。退款后，下次联网时清除授权（照搬 pasteguana）。

## 遥测

- **默认开启还是关闭**：沿用平台的规定。runjam_web 文档写的是"新 SDK 遥测默认关闭"。首次启动的引导页上给出开关和说明，由用户选择。
  - **首次启动的说明与选择已实现**（UI-10，ADR 0099）：第一次打开时弹出模态对话框，说明会发送什么、不会发送什么，用户必须在「不发送」和「发送」之间选一个（两个按钮权重相同，焦点默认在「不发送」，Esc 与点遮罩都不会关闭）。回答之前遥测一直是关闭的。选择记在 `userData/telemetry-enabled.json`：文件不存在或内容不对是「没选过」，`{"enabled":false}` 是「选了不发送」，两者可区分；选过之后不再问，之后在「设置 → 隐私」里改。
  - **同意只有被记录之后才算数**：偏好写不进磁盘时，开启会被撤回，对话框留着提示再点一次。
  - **限制**：对话框里没有隐私政策链接（链接来自发布配置，REL-03）；升级前从没动过开关的老用户也会被问一次。
- 事件白名单放在 `packages/platform/telemetry-events.ts`，**只记录计数和类别，不记录任何正文、路径、标题、搜索词**：

| 事件 | 字段 |
|---|---|
| `app_start` | 版本、平台、架构、系统版本、冷启动耗时 |
| `vault_opened` | 笔记数量分档（<100 / <1k / <10k / ≥10k） |
| `note_created` | 来源（新建 / 每日笔记 / 快速记录 / 模板） |
| `import_completed` | 导入器 id、数量分档、成功率、耗时 |
| `export_completed` | 格式 |
| `search` | 模式（quick/deep）、耗时、命中数分档、判定调用次数 |
| `ai_action` | 预设 id、来源（托管 / 自备 Key）、成功与否、耗时、token 数 |
| `mcp_tool` | 工具名、客户端名称、成功与否 |
| `paywall_shown` / `purchase_started` / `purchase_completed` | 功能名、SKU |
| 错误 | 错误码、模块、堆栈（去掉用户路径后，只保留应用内文件名和行号） |

- 反馈：设置 → 帮助与反馈，可以选择附带日志（日志本来就不含正文）。照搬 pasteguana 的 request_id 去重。
- 公告和版本：通过平台的 `/updates/latest` 和 `/announcements` 获取（见 11）。

## 旧激活码方案取消（PLT-09）

按产品负责人 2026-11-19 的要求，知周不再提供旧激活码功能。设置、preload、IPC、客户端 SDK 和知周服务端兑换路由均移除；不部署旧兑换表迁移，不导入激活码。历史 ADR 保留供审计，不能作为当前开发或生产操作指令。既有账号登录与已签发离线授权验证不依赖兑换入口。

## 隐私政策和用户协议

需要发布以下页面，并在应用内引导页和设置里提供链接：

- 隐私政策：说明收集哪些遥测、AI 数据的流向、MCP 权限。
- 用户协议。
- 退款说明。

页面放在官网（knownnote.com，或者 runjam_web 承载的产品页），**内容由人工审定**。

## AI 钱包与充值（PLT-06）

设置 → 账号集中显示邮箱登录、AI 积分余额、充值和最近 100 条明细。正式充值只有 ¥10 档，对应 1,000 积分。充值需要邮箱登录；商品名称、微元金额和可支付状态从当前产品 `/catalog` 的 `ai10` 读取，无配置则显示暂未开放，不使用硬编码价格。主进程下单前复查目录并校验收银台域名。新增严格通道 `account.catalog` / `account.wallet` / `account.ledger`；明细不暴露服务端 detail。

浏览器付款后，账号页面每 4 秒检查、最长两分钟；仅累计充值增加才提示账号有充值到账。超时不等于支付失败，可手动刷新；重开收银台使用已有订单。离开页面或登出即停止轮询，切账号废弃旧响应。网络错误保留本次页面内的余额并标记上次同步，不伪造零余额，不自动重试下单。钱包与订单不落盘。

设置 → AI 服务 → 回答服务可选择「内置 AI（使用账号余额）」或自备服务。选用内置后，在主进程每次调用时读取当前登录会话；未单独指定的用途跟随回答服务。充值不自动修改选择。未配置自备聊天服务时默认内置 AI；未登录在打开 AI 问答或发送问题时引导邮箱登录，保留问题草稿。显式配置的自备模型/JEV 可继续使用，不强制注册；独立本地搜索仍不需要登录。参见 ADR 0076 与 0079。

## 邮箱注册与每日签到（PLT-07）

AI 助手可以直接邮箱注册/登录并打开积分面板，账号设置复用同一登录组件。支持邮件中的 6–10 位验证码，首次验证即注册。新增严格 IPC `account.credits` / `account.checkIn`，签到不接受金额/日期/用户 id。

共享后端独立分支提供 `GET /zznote/credits` 和 `POST /zznote/credits/checkin`。服务器按北京时间日期与账号生成唯一领取记录，复用原钱包锁和账本，`daily_reward` 可用于正常 AI 预留/扣减；不进入累计充值，从而不会伪装订单到账。prod/test、其他账号和产品均隔离。积分比例与每日赠送数从 `platform_credit_policies` 读取，未配置不赠送、不编造数值。当前赠送按永久账本保留；正式规则已由 PLT-08 确认，部署步骤见 `docs/platform/PLT-07-daily-credits.md`。

PLT-08 的迁移固定每日 100 积分与每元 100 积分。内置 AI 费率由共享后端按产品设置，现行规则为输入和输出合计 2 万 token 消耗 100 积分（ADR 0081）。禁止客户端提交积分金额，禁止为设置此规则改写用户现有账本。已启用支付商品仍需人工核对，迁移不自动改价或启用收银台。

## 平台实连与每日入口（PLT-09）

启动后左下角显示每日签到按钮：未登录点击打开邮箱注册/登录，成功后自动执行本次签到；已登录未签到点击直接请求服务端。已领取后隐藏，按北京时间跨日或窗口重新聚焦时更新；服务器记录拥有最终决定权，客户端不授予积分。多个钱包刷新与用户签到串行，避免登录时的自动刷新吞掉签到操作。全局唯一账号弹窗可从 AI 问答、签到或余额不足入口打开。

产品界面只说明每日 100 积分、每元 100 积分与永久有效，不展示 token 兑换规则。内置 AI 按服务器费率扣减。

反馈位于设置 → 关于，提供清晰的输入框、标签与聚焦状态。失败时保留正文和 request_id；只有服务端 HTTP201 + ok=true + 持久记录 UUID 才清空。未登录页面只渲染一份验证码错误。404 提示在线服务尚未开放，不再误导用户更新客户端。

遥测沿用 pasteguana 的真实 register → events 协议，主进程统一平台配置；安装标识与反馈一致，批次 ID 和内容在重试/重启期间稳定。4xx、断网、缺少确认均保留队列；仍默认关闭，关闭清队列，启用后只传白名单类别/计数/分档，不传原始堆栈。

2026-11-19 的真实生产核查发现 zznote 产品、签到策略表和 RPC 尚不存在，代理与 Supabase 直连均 404；因此本地通过不等于线上开放。当前三迁移、四入口部署、商户配置及只读 readiness 检查见 `docs/platform/PLT-09-online-rollout.md`。生产操作遵守 AGENTS.md 第 8 节，未部署前不宣称邮件或充值可用。


### UI-09 账号入口与生产开放

每日签到采用可关闭的左下角悬浮卡片，关闭仅记住本机当日（北京时间）的提醒偏好，不视为已签到；跨日再次提醒，账号积分面板仍随时可用。右上角AI入口只显示图标并保留无障碍名称/展开状态/快捷键。

2026-11-19负责人明确授权后，知周三份数据库迁移和四个Edge入口已部署；邮箱路由、账号/签到/AI报价鉴权、反馈输入校验通过，知周loginAvailable及hosted.available为true。实际邮件收取与登录后的签到仍需用户操作确认。支付商品未配置，不伪造可充值；未修改Secrets或商户商品。详见PLT-09上线文档的已执行记录。历史恢复新增ZZ_ACCOUNT_SIGNIN_REQUIRED守卫，规则见手册03。
