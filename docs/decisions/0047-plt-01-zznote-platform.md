# 0047 PLT-01 zznote 接入共享平台：契约对齐测试抓住三处断链

- 状态：已接受
- 日期：2026-11-15
- 任务卡：PLT-01（runjam_web 侧）+ PLT-03 遗留（客户端 API 对齐）

## 背景

PLT-01 要求在 runjam_web 仓库新增 zznote 产品。上一轮 PLT-03 时客户端的 `PlatformClient` 是**照手册猜的**接口（路径 `/account/code`、`/billing/balance` 等都是编的），遗留里明确标注"待与 PLT-01 实际路由对齐"。本轮 runjam_web 在本地可访问，两件事一起做。

## runjam_web 侧改动（分支 feat/zznote-product）

| 文件 | 改动 |
|---|---|
| `migrations/20261115184658_zznote_product.sql` | `platform_products` 插入 zznote（指纹 64 位 hex、device-v1）；offers 四条**先 enabled=false**（等 Waffo 商品回填，避免用户点进不存在的商品） |
| `_shared/handler.mjs` | 产品集合与路由正则加 zznote；`/ai/chat/completions` 对 zznote 开放 |
| `_shared/ingest.mjs` / `services.mjs` | 产品白名单；`chatCompletion` 白名单 |
| `clients/platform-client.mjs` + `.d.mts` | `products` 集合与 `ProductId` 类型 |
| `scripts/smoke-edge-clients.mjs` / `check-live-billing.mjs` | 产品循环加 zznote |
| `docs/shared-platform-operations.md` | 7 步人工操作清单（迁移 → Waffo 建商品 → 回填 offers → 部署 → 验证 → 取公钥） |

`issueDeviceLicense` 已带 product 参数、`platform_command` RPC 按 `machine_pattern` 校验指纹，zznote 无需改这两处。

## 客户端对齐（zznote-app 分支 fix/PLT-03b-api-alignment）

契约测试**抓到三处断链**——两边都是"各自实现、各自测试通过"，拼起来才暴露：

1. **路径全错**：客户端 `/account/code` → 服务端 `/auth/code`；`/account/login` → `/auth/verify`；`/billing/balance` → `/account`（快照的 wallet）；`/billing/order` → `/checkout`；`/device-pro/license` → `/pro/restore`。
2. **`/account` 是 GET**：客户端 `call` 一律 POST，服务端对 GET 路由的 POST 返回 404。`call` 加了 method 参数。
3. **响应字段是 camelCase**：服务端回 `{checkoutUrl, orderId}`，客户端解析的是 `{checkout_url, order_id}`。

另补两处：`logout()` 调服务端吊销会话（原来只清本地，服务端会话要等 30 天自然过期）；验证码接受 6–10 位（服务端兼容历史码）。

## 契约测试（关键交付）

`apps/desktop/tests/zznote-server-contract.test.ts`：**直接 import runjam_web 的 handler**（纯 .mjs，Node 能跑），用假 services + 真路由，把 `PlatformClient` 的每个方法走一遍：

```
requestCode → zznote/auth/code
login → zznote/auth/verify（token 解析成功）
balance → zznote/account（GET，wallet.availableMicros）
createOrder → zznote/checkout
fetchLicense → zznote/pro/restore
logout → zznote/auth/logout
```

第二条：服务端 `issueDeviceLicense` 签发 → 客户端 `checkLicense` 离线验签（带 machineId）→ 通过。

这种测试是**双仓联调的唯一可行替代**（没有本地 Supabase）：路由匹配、方法匹配、字段名匹配、签名算法匹配，全在一处验证。runjam_web 不在预期位置时自动 skip（CI 单仓跑不了）。

## 验证

- runjam_web：`npm test` 60 项全过（新增 zznote-product 4 项）+ `deno check` 通过
- zznote-app：`pnpm check` 六步全过；全仓 1438 通过（5 条沙箱限制同前）
- 契约测试 2 条全过

## 遗留

- **生产部署未执行**：迁移、Waffo 商品、Edge 部署按操作清单人工执行（docs/shared-platform-operations.md 的 zznote 段）。
- **`PLATFORM_BASE` 指向生产代理**：部署前登录/购买会失败并降级为免费版（正确行为）。
- **开发模式 environment 不匹配**：客户端 `demo` vs 服务端 `test`/`prod`——联调开发版时需把客户端 environment 改 `test`。
- **AI-02 的余额展示**：`balance()` 已对齐，但 AI 队列走托管路由的接线（`/ai/chat/completions` + Bearer 会话）未做——属 AI-02 的界面接线部分。
