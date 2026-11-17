# 0051 REL-01 签名与公证接入 CI：守卫从「禁止签名」改为「机密不得进仓库」

- 状态：已接受
- 日期：2026-11-15
- 任务卡：REL-01（依赖 M0-03）

## 背景

M0-03 的守卫是「**不允许任何签名配置**」——因为那个阶段只产出未签名包。REL-01 之后签名是**目标**，原守卫必须改，但机密的边界要守住。

证书文件本身拿不到（人工准备），但**接入代码**全部可做：entitlements、CI 注入逻辑、公证脚本、签名后校验、守卫规则。

## 决定

### 1. 守卫规则：从「禁止签名」改为「机密不得进仓库」

| 配置项 | M0-03 | REL-01 |
|---|---|---|
| `identity: null` | 允许 | 允许（ad-hoc） |
| `identity: "Developer ID..."` | **拒绝** | 允许（CI 注入） |
| `hardenedRuntime: true` | 拒绝 | 允许 |
| `notarize` | 拒绝 | 允许（本身不含机密） |
| `cscLink` / `cscKeyPassword` | 拒绝 | **仍拒绝**（证书路径与密码只能走 Secrets） |
| entitlements 文件缺失 | 不检查 | **拒绝**（缺失会静默少权限） |

`identity: ''`（空字符串）也拒绝——用 `null` 表达「不签名」，空串是配置错误的信号。

### 2. 有证书才签名，**判断依据是 Secrets 是否存在**

不是「在哪个分支」也不是「是否 tag」。分支判断会让「fork 上永远不签名」变成隐性规则，而且本地开发想试签名时还得改 workflow。

CI 里：
```bash
if [ -n "$CSC_LINK" ]; then CSC_IDENTITY_AUTO_DISCOVERY=true;  # 正式签名
else CSC_IDENTITY_AUTO_DISCOVERY=false; fi                      # ad-hoc，不失败
```

### 3. 公证在 electron-builder **之外**单独跑

`notarize: true` 会让公证失败导致整个打包失败——「签名成功但公证凭据过期」时连包都拿不到。

分开跑：签名产物先落盘，公证失败只让「可分发性」降级（用户仍可右键打开），包还在。

`scripts/notarize.cjs` 找不到 `.app` 时**报错退出**而不是静默跳过——静默跳过会让「公证一直在跑但什么也没做」成为长期无人发现的问题。

### 4. entitlements 需要**两份**，继承那份是关键

`hardenedRuntime` 下**每个可执行文件**都要签名并带 entitlements。MCP 用 `ELECTRON_RUN_AS_NODE` 启动同一个二进制——没有 `entitlementsInherit` 时子进程会被系统 SIGKILL。

这与 ADR 0010 的 `runAsNode` fuse 是同一件事的两面：fuse 决定「能不能用这个方式启动」，entitlements 决定「启动后会不会被杀」。

内容只申请 `allow-jit` 与 `allow-unsigned-executable-memory`（V8 需求）。**不申请**摄像头/麦克风/通讯录/位置/Apple Events——应用不调用任何系统隐私 API，多申请一条就多一分被滥用的面，公证审核也会质疑。

### 5. 签名后必须**校验**

「以为签了其实没签」是打包流程的经典沉默失败。CI 里加 `codesign --verify --deep --strict` 并打印 Authority/TeamIdentifier/entitlements，日志里能直接看到签没签、签的谁。

### 6. 顺手修掉一个**真实配置错误**

`extraResources` 里有一个 `"//": "注释"` 字段——electron-builder 26 的 schema **不接受额外属性**，整个配置校验直接失败。

这个错误 M0-03 时就存在，但从未真正跑过 electron-builder（`pnpm dist:mac` 在 `pnpm build` 阶段就被沙箱拦住了）。本轮验证配置时暴露：把注释移到文档。

## 验证

- `pnpm check` 六步全过
- `apps/desktop/tests/signing-guard.test.ts` 13 条：ad-hoc 允许、CI identity 允许、notarize 允许、cscLink/cscKeyPassword 拒绝、空串 identity 拒绝、非字符串 identity 拒绝、entitlements 缺失拒绝；真实配置断言（hardenedRuntime、两份 entitlements、不申请隐私权限、workflow 引用 Secrets 且无证书路径）
- `tests/release.test.mjs` 10 条（更新 2 处旧契约）、`tests/ci.test.mjs` 10 条（新增签名凭据断言）
- **实测 electron-builder 接受配置**：走到 `packaging platform=darwin arch=arm64` 阶段并下载 Electron 44.11.3，失败在沙箱禁止删除 lockfile（与签名配置无关）

## 需要人工准备的（REL-01 真正的前置）

1. **macOS**：Developer ID Application 证书（`.p12` + 密码）→ Secrets `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD`
2. **公证**：Apple ID、App-Specific Password、Team ID → Secrets `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID`
3. **Windows**：EV/OV 代码签名证书 → Secrets `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`

配置齐后推 tag，CI 自动签名 + 公证 + 校验。

## 遗留

- **证书未接入**（需人工提供）。
- **签名后复测 E2E 的 `--no-sandbox`**：M0-03 遗留，签名后可能不再需要（`--no-sandbox` 本身会削弱隔离，能不用的前提就是有签名）。
- **Windows 未签名**：`signtoolOptions` 未配（证书格式未定：EV/OV/Azure Trusted Signing 三种方式不同）。
- **`afterSign` 钩子未用**：公证走独立脚本而非 electron-builder 钩子（见决定 3）。
