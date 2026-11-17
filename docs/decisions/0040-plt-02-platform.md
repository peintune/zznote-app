# 0040 PLT-02 平台层：指纹归一化、授权离线验签、遥测白名单可执行

- 状态：已接受
- 日期：2026-11-15
- 任务卡：PLT-02（依赖 M0-01）

## 背景

手册 10 要求「照搬 pasteguana 的 `lib/*`，放进 `packages/platform/`」，并特别要求：
- 指纹前缀改成 `zznote.machine.v1`，**原始机器 ID 不上传**（旧版直接上传了）；
- 遥测默认关闭，只记计数与类别；
- Pro 判断以本机 Ed25519 授权为准（离线可用）。

本卡交付**纯逻辑层**（无 Electron 依赖）：额度、授权验签、指纹、遥测、支付地址校验、平台客户端。服务端地址与真实商品配置属 PLT-01（另一个仓库）。

## 决定

### 1. `entitlements` 是「功能开关的唯一真相」

`PLANS` 与 `can()` 是唯一判定点。界面 ProGate、IPC 校验、导入器可用性全读它——否则会出现「界面锁了但 IPC 没锁」的绕过。

`Feature` 是联合类型，新增功能时 `can()` 里的穷尽性检查会编译报错，不会静默漏判。

### 2. 指纹：**同一台机器必须永远产出同一个指纹**

这是本卡最先踩的坑，且后果直接是「买完 Pro 变免费」：

```ts
// 第一版
const compact = stable.trim().replace(/-/g, '');      // 校验用这个
if (!/^[a-f0-9]{32}$/i.test(compact)) throw ...;
return sha256(`${PREFIX}\0${platform}\0${stable.trim().toLowerCase()}`);  // 哈希用这个（保留连字符）
```

`A-B` 与 `AB` 都通过校验，但哈希不同 → 同一台机器两个指纹。单测抓到的。

修法是**归一化一次、校验与哈希都用归一化后的值**。

三层隐私保证：
- 原始 UUID 绝不进指纹（测试断言结果里不含原始值的任何片段）；
- 哈希输入带 `zznote.machine.v1` 前缀 + 平台名 → **跨产品、跨平台不可关联**；
- 全 0 / 全 f 视为无效（虚拟机与权限不足的典型表现）。

### 3. 授权离线验签：每个字段都要校验

只验签名**远远不够**——攻击者可以拿一份**别人**的合法授权（签名有效）来用。所以必须逐项校验：

| 字段 | 防的是什么 |
|---|---|
| `machineId` | **最关键**：别人的授权不能用在你的机器上 |
| `product` | 跨产品复用（pasteguana 的授权不能解锁 zznote） |
| `environment` | 测试授权不能当正版用 |
| `issuer` | 别家的签发者 |
| `tier` / `kind` / `version` | 降级绕过（拿到 `tier: free` 的签名却当 Pro） |
| `orderId` | 退款时定位订单 |
| `issuedAt` | 未来时间伪造长期有效（允许 60 秒时钟偏差） |

**先验签再解析**：直接 `JSON.parse` 未验签的内容等于把攻击者的数据喂给解析器。

### 4. 遥测白名单做成「类型 + 运行期双重校验」

手册的隐私承诺是「只记计数和类别，不记正文、路径、标题、搜索词」。写在文档里没用，所以：

- **类型层**：`TelemetryEvents` 每个事件的 props 是精确形状，想带 `query` 字段就编译不过；
- **运行期**：`sanitizeEvent` 只保留白名单字段，**其余一律丢弃**（不只是报警）。renderer 传来的是任意 JSON，类型系统管不到；
- **数量分档**：`sizeBucket()` 返回 `'<100'` 而不是真实值——精确值也能用于指纹识别。

`validateEvent` 再检查值的合理性（字符串长度、数字范围），防止「把正文塞进 `importer` 字段」。

### 5. 堆栈必须去掉用户路径

`at /Users/alice/我的笔记库/x.js:12` 会泄露用户名与笔记库路径。`sanitizeStack` 只保留 `文件名:行:列`，并过滤 `node_modules` 与系统路径。

### 6. 关闭遥测要**清空队列并落盘**

只「不再上报」不够——用户关了开关，下次启动还是会把之前攒的发出去。所以 `setEnabled(false)` 立刻清空内存队列并写盘。

### 7. 支付地址用**精确域名白名单**

`endsWith('waffo.ai')` 这类匹配会被 `evil-waffo.ai` 与 `waffo.ai.evil.com` 骗过。所以用 `Set` 精确匹配，并额外拒绝：
- 非 https（中间人可改）；
- 带账号（`https://waffo.ai@evil.com` 看起来像 waffo）；
- 带端口（另一台机器）。

### 8. 从磁盘恢复遥测队列时**只从白名单重建**

磁盘内容不可信（用户可能改 JSON 把任意内容塞进上报）。`isRestorable` 对每条做完整校验：事件名合法、字段过白名单、时间可解析、值在范围内。

### 9. 不重试就不重放

`PlatformClient` 不做自动重试。429/5xx 直接失败并给出可操作的话。自动重试在**计费场景**有风险（重复下单），属于 AI-02 与 PLT-03 一起设计的事。

## 验证

- `pnpm check` 六步全过
- `packages/platform` 73 条测试：entitlements 17 / device-pro 22 / telemetry 21 / security 13

测试覆盖的都是**边界与攻击面**而非正常路径：每个授权字段一个反例、每个钓鱼 URL 形态一个反例、每类不该记的字段一个反例。

## 后果

- PLT-03（账号/购买/ProGate 界面）可以直接用 `can()` 做门控、用 `paymentUrl()` 校验跳转。
- AI-02（托管路由）与 PLT-05（遥测埋点）的本地侧已就绪，只差服务端。
- 主进程接线时需要：`Telemetry` 的 `store` 用文件实现、`MachineIdentity` 用默认 reader、`PlatformClient` 配 `baseUrl`。

## 遗留

- **没有主进程接线**：`window.zz.platform.*` 的 IPC 通道、safeStorage 存会话 token——属 PLT-03（需要 UI）。
- **没有账号会话持久化**：`Session.token` 目前只在内存，落盘要 `safeStorage`（PLT-03）。
- **没有「恢复购买」的完整流程**：需要 `fetchLicense` + 本地验签 + 失败提示，逻辑齐了但没串成状态机。
- **退款后清除授权未实现**：需要「联网时检查 license 状态」的定时任务，属 PLT-03/PLT-01。
- **旧激活码兑换（PLT-04）未做**：需要人工导出旧数据 + 服务端 `/legacy/redeem`。
- **遥测的 `register` 事件未实现**：手册要求首次启动注册设备（`arch`/`os_version`），当前只有事件上报，没有独立的注册步骤。
- **`PlatformClient` 的路径拼接假设了 `/platform/<product>/<path>` 结构**：需与 PLT-01 的实际路由对齐后微调。
