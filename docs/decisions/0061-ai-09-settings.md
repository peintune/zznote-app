# 0061 AI-09 AI 设置：密钥只进不出

- 状态：已接受
- 日期：2026-11-16
- 任务卡：AI-09

## 背景

AI-08 把「问笔记」接出来了，但 `answer` 档（真正生成回答）**用不了**——
用户没法配 API Key，只能手改配置文件。

而 `packages/ai` 的 `AiSettings` 早就写全了：多 provider、按用途分档、
`safeStorage` 加密、乐观锁（`revision`）、`sessionOnly` 内存模式、
`clearKey` 显式清除。这是一段典型的「能力齐全但没有入口」的代码。

## 决定

### 1. 密钥只进不出（这个文件的核心）

| 方向 | 允许 | 说明 |
|---|---|---|
| renderer → 主进程 | ✅ `key` | 只在 `saveProvider` 里出现一次 |
| 主进程 → renderer | ❌ 永不 | 连加密后的 base64 都不给 |

`ai.getSettings` 返回的 provider **只有 `hasKey: boolean`**，没有密钥字段。
这不是「为了简洁」——能回读就意味着 renderer 内存里有明文，一次 XSS、
一次调试协议连接、一份错误报告就可能带走它。

三重保证：
1. `AiSettings.public()` 本身裁剪掉 `encryptedKey`（AI-01 已实现）；
2. IPC 契约 `ai.getSettings` 的 output 是 `.strict()`，多一个字段校验就失败；
3. E2E 断言返回体里不含密钥字符串，且 provider 字段清单**精确匹配**
   （多一个字段测试就红）。

第 3 条是「以后有人图方便加个字段就破」的那种防线——所以它必须是
**字段清单断言**，而不是「不含某个字符串」。

### 2. 写操作只回 revision

`saveProvider` / `removeProvider` / `setRouting` 都返回 `{ revision }`，
不回完整设置。

理由：完整设置里总有一天会被塞进敏感字段；让每个写操作都带一份，
就是给敏感数据多一条出口。只回 revision 更省，也更容易审。

界面每次改完主动 `refresh()` 一次，多一个请求值得。

### 3. 表单独立成组件，密钥草稿生命周期关在里面

`SettingsAiForm.vue` 自己管 `key` 草稿：
- 挂载时**从空开始**（不填已保存的值，服务端也不给）；
- 提交后立刻 `key.value = ''`；
- 卸载即丢弃。

这样「明文密钥在 renderer 内存里的存活时间」被压到最短，而且这个约束
写在组件内部，不依赖调用方记得清空。

### 4. 端点只填基础地址

默认值给 `https://api.deepseek.com` 而不是完整路径——`resolveEndpoint`
会自动补 `/v1/chat/completions`，还会纠正少打一个 `s` 的 `/chat/completion`。

少让用户输一段就容易错的字符串。这点也写进了 i18n 提示。

### 5. 安全存储不可用时**拒绝保存**，不静默降级

Linux 的 `basic_text` 后端等于明文（Electron 用固定密钥加密，任何能读文件
的人都能解）。这种情况下：
- 不勾「仅本次运行」→ 保存**报错**，不是悄悄存成明文；
- 勾了 → 只存内存，重启要重输。

这条是 `AiSettings` 原有行为，这次补了测试盯着它不被改坏。

### 6. 「高级」折起来

`routing` 有四个用途。多数人只配一个，所以 judge/complete/organize 三档
收进折叠区。不逼用户理解「为什么判定要用另一个模型」——但需要省钱的人
能找到。

## 顺带修的一个真 bug

「配好 AI 后，问笔记的标题仍是『在笔记里查找』」。

原因：标题判断用的是 `mode === 'answer'`，而 `mode` 是**上一次提问的结果**，
初始值是 `search`。所以配完 AI 回来，标题不变，用户会以为没生效。

改成按「有没有配 AI」判断。但要注意反例：配了 AI、用户又勾了「只看检索」时，
标题仍是「问笔记」——这时**结果区自己会说明**「这不是 AI 回答，是原文片段」
（`.mode-hint`），所以不构成误导。

这个区分也更新进了 `ask-mode.ts` 的注释与单测。

## 后果

- 新增 `ai.getSettings` / `ai.saveProvider` / `ai.removeProvider` /
  `ai.setRouting` 四个 IPC 通道（契约 / preload / preload-api 三处）。
- 新增 `main/ai-config-ipc.ts`、`renderer/components/SettingsAi.vue` +
  `SettingsAiForm.vue` + `styles/settings-ai.css`。
- `SettingsView` 加「AI 服务」导航项（放在「索引」与「账号」之间）。
- 行数上限又撞了两处：`SettingsAi` 306 → 拆出表单组件；`SettingsView` 301
  → 压掉空行。

## 验证

- `packages/ai/tests/ai-settings-security.test.ts` 11 条：
  - 密钥 4 条（public 不含密钥、内存模式不落盘、安全存储不可用拒绝保存、
    落盘无明文）；
  - 端点 7 条（补全路径、纠正少 `s`、拒绝明文 HTTP、允许本机 HTTP、
    拒绝带账号密码、拒绝带查询串）。
- `ai09.mjs` 14 条断言，已加入 `test:e2e`，重点是：
  - `getSettings` 返回体不含密钥字符串；
  - provider **字段清单精确匹配**（7 个字段，没有 key 类字段）；
  - 落盘文件不含明文；
  - 配好后 `ai.status.configured` 变 true、问笔记标题变「问笔记」。
- 全仓 1609 通过；E2E 十五套全过。

## 未做

- **真实调用验证**：没有真实 Key，`answer` 档的端到端（判定 → 生成 → 引用）
  只在 `packages/ai` 的单测里用假 `generate` 覆盖过，没有跑过真实 HTTP。
  这需要人工配一个 Key 试一次。
- **流式输出**：`queue.submit` 支持 `onText`，但 IPC 是一次性返回。
- **托管 AI 选项**：`HOSTED_PROVIDER_ID` 已存在，但 `/ai/chat/completions`
  的生产部署未执行（PLT-01 的遗留），所以界面上没暴露「用内置 AI」。
- **连接测试按钮**：「保存前先试一下能不能通」体验会更好，但要发一次
  真实请求，失败时的错误归一化还没做。
