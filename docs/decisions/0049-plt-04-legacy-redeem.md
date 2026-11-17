# 0049 PLT-04 旧激活码兑换：哈希不落明文、独立函数不碰 platform_command、幂等不占名额

- 状态：已接受
- 日期：2026-11-15
- 任务卡：PLT-04（依赖 PLT-01、PLT-02）

## 背景

旧版激活码绑定 MAC/machineId、每码最多 3 台设备，记录在旧后端。手册 10 的迁移方案：人工导出激活码表 → 只存哈希 → 客户端提供兑换入口 → 平台核验后签发本机 Pro。

## 决定

### 1. 只存激活码的**哈希**（sha256('zznote:'+code)）

导入文件可能被误提交或备份泄露。明文激活码等于直接送 Pro——一个码就是一份授权。

哈希口径三处一致：migration 的 `platform_legacy_redeem`、导入脚本 `import-legacy-codes.mjs`、客户端 `PlatformClient.redeemLegacy`。客户端**在主进程算哈希**，不把「客户端会算什么哈希」暴露给 renderer。

### 2. 兑换动作做成**独立函数** `platform_legacy_redeem`

第一版想给 `platform_command` 加 `legacy.redeem` 分支——但那要 `create or replace` 整个几百行的函数体，抄错一处就是全平台故障。独立函数可以单独授权、单独回滚，`platform_command` 一行不动。

### 3. **幂等**：同一机器对同一码重复兑换，返回 `reused: true` 不占新名额

兑换窗口长期有效（手册建议），用户重装/重试是常态。每次都占名额的话，重装三次就把自己的码用完了。

### 4. 兑换订单与正常购买**同形**（kind=device、status=paid、amount=0）

统一审计：后台查订单时不需要区分「这个 0 元订单是什么」。`source_key` 带 `legacy-redeem:` 前缀可追溯。

### 5. Edge 路由只对 zznote 开放，且在鉴权段**之前**

兑换是机器绑定（machineId 在请求体里验签指纹格式），不需要登录。放在鉴权段之前与 `/pro/restore` 同类。其它产品请求这个路径落到鉴权段返回 401（测试断言 `legacyRedeem` 未被调用）。

### 6. 客户端兑换失败**返回错误而不是抛异常**

兑换是用户主动操作且输入不可控（码打错、名额满、码停用都正常）。`redeemLegacy` 把错误包进返回值，界面直接显示，不打断设置页。

### 7. 旧版数据检测**未做**（有意的）

手册说「检测到旧版 userData 里的 `register` 记录就提示兑换」。旧版 Electron 的 userData 路径与本应用不同（ productName 变了），检测要做路径探测且旧版数据格式未知——盲写会误报。等真实旧版安装确认路径后再接（界面提示只需一行）。

## 验证

- runjam_web：`npm test` 62 项全过（新增 2 项：路由只对 zznote 可达 + 哈希口径一致）+ deno check 通过
- zznote-app：`pnpm check` 六步全过；account-service 新增 3 条（新兑换保存授权变 Pro / 重复兑换幂等 / 失败返回错误不抛异常）

## 人工操作清单（已并入 runjam_web 的 operations 文档）

1. 从旧后端导出激活码清单（每行一个码，可选 `code,maxDevices`）。
2. `node scripts/import-legacy-codes.mjs codes.txt --dry-run` 预检，去掉 `--dry-run` 正式导入。
3. 应用两个 migration（`20261115184658` 产品 + `20261115194109` 兑换表）。
4. 部署 Edge 后在设置 → 账号 → 「我是老用户」实测一次。

## 遗留

- **旧版数据检测未做**（见决定 7）。
- **兑换界面文案未过审**：当前是「我是老用户：兑换旧激活码」，发布前与 REL-03 的文案一起审定。
- **后台关闭兑换窗口**：表里有 `enabled` 字段，但管理界面/SQL 操作入口未做（直接 SQL 即可）。
