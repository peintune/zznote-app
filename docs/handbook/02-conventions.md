# 02 开发规范与 Agent 工作方式

## 编码规范

- TypeScript `strict: true`，禁止 `any`；确实要用时加注释说明原因。
- 禁止 `eval` 和 `new Function`；解析 JSON 只用 `JSON.parse`，外面包 try/catch，再用 zod 校验。
- 单个文件不超过 400 行，单个 Vue 组件不超过 300 行，超了就拆。旧代码里 2000 行的组件不要再出现。
- 界面文字统一放进 `apps/desktop/src/renderer/i18n/zh-CN.ts`，先只做中文，但禁止在组件里硬编码字符串，方便以后加英文。
- 错误：抛出 `ZzError(code, message, cause)`，错误码登记在 `packages/shared/errors.ts`，界面根据错误码显示中文提示。
- 日志：用 `log.scope('模块')`。禁止记录笔记正文、AI 的 Prompt 和回答、Key、token。
- 依赖：新增依赖前先确认三件事：许可证允许商用（MIT/Apache/BSD/ISC/MPL）、最近一年还在维护、体积可以接受。在 PR 描述里写明理由。**禁止依赖需要私有源 token 的包。**
- 格式化和 lint：Prettier + ESLint（typescript-eslint、vue）。`pnpm check` 依次跑类型检查、lint、依赖方向检查、gitleaks。

## 测试要求

| 层 | 工具 | 要求 |
|---|---|---|
| packages/* | Vitest | 公共函数都要有单元测试；core、index、retrieval、importers、platform 的覆盖率 ≥ 80% |
| Markdown 往返 | Vitest 快照 | `eval/markdown-fixtures/` 里每个样例都要满足"解析后再序列化"内容不变，见 04 |
| 导入器 | Vitest + fixture | 每种来源至少准备 3 个真实样例导出包，脱敏后放进 `packages/importers/fixtures/` |
| Electron 端到端 | Playwright `_electron` | 用独立的临时 userData 和临时笔记库；要有模拟平台服务和模拟 AI 服务，参考 pasteguana 的 `tests/electron-harness.cjs` |
| 检索 | `eval/` 脚本 | 改检索逻辑的 PR 要贴出评测前后的 Recall@5 对比，见 08 |
| 安全 | Vitest | 路径逃逸、IPC 非法入参、HTML 预览脚本隔离，都要有回归测试 |

## Git 规范

- 主分支 `main`，任务分支 `feat/<任务卡ID>-<简述>`、`fix/...`。
- 提交信息用 Conventional Commits，例如 `feat(editor): 支持图片粘贴保存到附件目录 [ED-03]`。**禁止 "a"、"update" 这种提交信息。**
- 一张任务卡对应一个 PR。PR 描述写清：做了什么、怎么验证、截图或录屏（界面相关时）、遗留问题。

## 完成标准（DoD）

一张任务卡满足以下全部条件才算完成：

1. 任务卡里的验收标准逐条满足，并在 PR 里逐条勾选。
2. `pnpm check && pnpm test` 全部通过；涉及界面的，相关端到端测试也通过。
3. 没有违反 01 里的安全基线。
4. 新增的设置项、IPC 通道、遥测事件、错误码，都已登记在对应的注册表文件里。
5. 文档更新：改了行为就改手册对应章节；做了取舍就写 ADR。
6. 不留 TODO，除非同时开了后续任务卡并写上卡号。

## 给 Agent 的规则

- **先读后写**：开工前读 AGENTS.md、本手册的 README/01/02，以及任务卡引用的章节。
- **不要扩大范围**：只改任务卡涉及的包。发现别处有问题，写进总结作为建议，不要顺手改。
- **旧代码只读**：`kepler_web` 和 `tailingai_desktop-test` 只作参考，**不要整段复制**（旧代码有安全问题和 bug，见 13）。可以借鉴交互和思路。
- **复用 pasteguana 时**：拷过来后要改掉产品名、地址和剪贴板相关的逻辑，并在文件头注释写明来源，例如 `// ported from pasteguana/lib/account.js @<commit>`。
- **涉及 runjam_web 的改动**（新增产品、表、Edge 路由）要单独开 PR 到 runjam_web 仓库，并遵守那个仓库自己的 AGENTS.md 和 `docs/shared-platform-operations.md`。**生产数据库迁移和 Secrets 必须由人工执行**，Agent 只写迁移文件和操作说明。
- **遇到不确定的事实**（某个库是否仍然开源、某个 API 是否存在）：先做最小验证（安装后跑一下），不要凭记忆。手册里标了"需验证"的地方，验证结论要写进 ADR。
