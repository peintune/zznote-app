# 0041 PLT-05 遥测接线：关闭时零写入、埋点全在主进程、开关必须落盘

- 状态：已接受
- 日期：2026-11-15
- 任务卡：PLT-05（依赖 PLT-02）

## 背景

PLT-02 交付了 `Telemetry` 纯逻辑（队列、白名单、退避）。本卡把它接进主进程：决定存哪、发到哪、在哪打点。

## 决定

### 1. 关闭状态下**零写入**

第一版 `Telemetry` 构造函数无条件调 `persist()`，于是关闭状态也会创建一个空的 `telemetry.json`。

用户看到这个文件会直接怀疑「说了关还在写盘」——即使内容是空的，这件事本身就是信任问题。单测抓到的，修法是把 `persist()` 挪到 `if (this.enabled)` 里。

### 2. 埋点全在主进程，**不开 IPC 写通道**

IPC 只有三个：`telemetry.status` / `telemetry.setEnabled` / `telemetry.flush`。**没有** `telemetry.record`。

理由：renderer 传来的是任意 JSON，如果允许它上报事件，「不记录正文」的承诺就完全靠 renderer 自律。埋点放在主进程，那里才知道真实发生了什么（导入完成、导出成功、检索耗时），也无法被前端伪造。

### 3. 开关必须落盘

`userData/telemetry-enabled.json` 存一个布尔值。不落盘的话用户开启后重启又变回关闭，会让人觉得「开关没用」。

关闭时也写 `false` 而不是删文件——「文件存在」表示用户做过选择，与「从没选过」区分开。

同理 `setTelemetryPersistence` 用注入而不是直接 import `index.ts`：那会让 IPC 模块在测试里必须拉起整个 Electron，也会形成循环依赖。

### 4. 打点函数不判空

`track()` / `trackError()` 用便利函数包一层，内部 `current?.`。埋点应该「无处不在」，不该让每个业务点写一堆 `?.`。

### 5. `app_start` 只打一次，且在安装后立刻打

冷启动耗时只有这一个来源。用 `process.uptime()` 而不是 `Date.now() - timestamp`：后者受系统时间调整影响（用户改时区会让耗时变成负数）。

### 6. 4xx 当作已处理，5xx 才重试

`buildSender` 里区分：`4xx` 说明请求本身有问题（字段不合法、产品 id 错），重试一万次也不会成功，所以视为投递成功并从队列移除；`5xx` 保留队列等退避重试。

这个区分很重要——不区分的话，一个错误的 `product` 配置会让队列永远卡在 100 条并无限重试。

### 7. 事件字段的真实含义要核准

`import_completed` 的 `success` 字段一开始我写成了「`status === 'ok'` 的条数」，但实际 `status` 有 `ok` / `skipped` / `renamed` / `overwritten` / `failed` 五种。**跳过与覆盖也是处理成功**，只有 `failed` 才是失败。写错会让成功率看起来永远很低。

## 已接线的埋点

| 事件 | 位置 |
|---|---|
| `app_start` | `index.ts` 启动时（含冷启动耗时） |
| `import_completed` | `import-ipc.ts`（导入器 id、条数分档、成功率分档、耗时） |
| `export_completed` | `export-ipc.ts`（只记格式） |
| `note_created` | `notes-ipc.ts`（`daily` 仅在首次创建时打、`capture`） |
| `error` | 导入/导出失败时（堆栈已脱敏） |

**未接线**：`vault_opened`、`search`、`ai_action`、`mcp_tool`、`paywall_shown`、`purchase_*`。前三者需要业务层配合（检索在主进程 worker、AI 在 `AiQueue`、MCP 在独立进程），后三者属 PLT-03。

## 验证

- `pnpm check` 六步全过
- `apps/desktop/tests/telemetry-service.test.ts` 12 条 + `packages/platform` 73 条

关键断言：
- 关闭时**文件不存在**；
- 落盘的 props 键只有白名单里的 4 个；
- 堆栈里不含 `/Users/alice` 与笔记库名；
- 切换关闭后磁盘上的队列为空数组。

## 遗留

- **`search` / `ai_action` / `mcp_tool` 未接线**：分别需要索引 worker、`AiQueue`、MCP 进程配合。`ai_action` 尤其重要（成本相关），但那要在 AI-02 的计费落地后一起做。
- **`vault_opened` 未接线**：需要文件树提供「笔记数量」，目前没有现成的计数入口。
- **没有首次启动的引导页**：手册要求「首次启动的引导页上给出开关和说明」，当前只有 IPC 接口，界面属 PLT-03。
- **没有「立即发送」的界面入口**：`telemetry.flush` 通道有了，但没有设置页。
- **`register` 事件未做**：手册要求首次启动注册设备（`arch`/`os_version`），当前直接开始上报事件。
- **`mcp_tool` 需要跨进程上报**：MCP 是独立进程（ADR 0010），要打点得走 IPC 回主进程，属 MCP-02 的工作。
