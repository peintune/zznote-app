# 0002 M0-01 单仓库骨架的工具链取舍

- 状态：已接受
- 日期：2026-11-14
- 关联：任务卡 M0-01、AGENTS.md 第 3/4 节、docs/handbook/01-architecture.md、02-conventions.md

## 背景

M0-01 开始时仓库只有文档、没有任何 commit，也没有 pnpm 命令（本机 Node 22.22.2、corepack 0.34.6、系统没有 gitleaks 二进制）。任务卡要求克隆后 `pnpm i && pnpm check && pnpm test` 全部通过，并且反向依赖必须被 `pnpm check` 拦下。手册没有规定具体版本和工具内部实现，按"最小、安全、可测试"原则决定，并按 AGENTS.md 硬性规则 17 对库的版本、API、许可证做实测。

## 决定

1. **包管理**：pnpm 12.18.0，用 `packageManager` 固定；workspace 范围为 `apps/*` 与 `packages/*`。11 个包统一命名 `@zznote/<name>`，包间依赖一律 `workspace:*`；`apps/desktop` 作为第 12 个工作区项目。
2. **源码直出，不预编译**：M0-01 阶段每个包只有 `src/index.ts` 占位导出，`exports` / `types` / `main` 都指向这个 TS 文件；`tsconfig.base.json` 的 `paths` 与 `vitest.config.ts` 的 `resolve.alias` 用同一套映射，保证 tsc、Vitest、编辑器解析一致。等 M0-02/M0-03 引入构建后再改为编译产物。
3. **TypeScript 固定 6.0.3**：registry 最新是 7.0.2，但 typescript-eslint 8.72.2 的 peer 要求 `<6.1.0` 且运行时直接抛错；TS 7 还移除了 `baseUrl`，`paths` 的目标必须写成 `./packages/...`。`@types/node` 固定 22.x，与本机及 Electron 44 内置 Node 22 对齐。
4. **`pnpm check` 六步串行编排**（`scripts/check.mjs`）：类型检查 → ESLint → Prettier → 依赖方向 → 文件行数上限 → 密钥扫描。任何一步失败即非零退出，逐步打印标签便于定位。额外的文件行数检查把硬性规则 15（TS/JS 400 行、Vue 300 行）自动化。
5. **依赖方向用 dependency-cruiser 18**，规则写在 `.dependency-cruiser.mjs`：`shared ← core ← index ← retrieval ← mcp` 逐级白名单，加上"core/index/retrieval/importers 禁止 electron""renderer 只能依赖 shared/editor/preview 且不能拿 Node"以及循环依赖检查。手册 01 的依赖图没标出 editor / preview / exporters / ai / platform，按最小假设定为 `shared`（exporters 额外允许 `core`）；`apps/desktop` 允许依赖所有包。
6. **密钥扫描双层**：`scripts/check-secrets.mjs` 始终跑内置最小规则集（规则单独放在 `scripts/secret-patterns.mjs`，有回归测试），检测到 gitleaks 二进制时再跑一次完整扫描。这样干净克隆上不装系统工具也能通过 check，CI 侧由 M0-03 固定 gitleaks 版本并验证 CLI 参数。
7. **`pnpm dev` 是环境自检占位**：M0-01 不碰 Electron 窗口（那是 M0-02 的范围），只校验 Node 版本并打印当前里程碑状态，命令行可用且退出码为 0。
8. **测试骨架**：每个包一个 smoke 测试（保证包可被独立解析，`pnpm --filter <包名> test` 真的能跑），根 `tests/` 两个测试分别验证 11 个包的工作区契约和 9 条密钥规则的命中与不误报。

## 备选方案

- **ESLint `import/no-restricted-paths`**：能拦截反向依赖，但无法提供可审计的依赖图和循环依赖检查，且对 tsconfig paths 的支持需要额外配置，故选 dependency-cruiser。
- **直接依赖 TS 7**：实测 `ESLint` 阶段报 `typescript-eslint does not support TS 7.0`，`pnpm peers check` 也列出 8 个未满足 peer，故放弃。
- **把 gitleaks 做成 npm 依赖**：未验证是否存在可可靠分发二进制的包，也不想引入需要私有源凭据的依赖；改为内置规则 + CI 二进制。
- **M0-01 就给每个包配 tsup 构建**：骨架阶段没有真实实现，过早引入构建产物只会增加维护成本。
- **`pnpm dev` 直接启动一个空 Electron 窗口**：会侵入 M0-02 的"Electron 壳与安全基线"范围，违反"不要扩大范围"。

## 证据

本机实测（2026-11-14，macOS arm64 / Node 22.22.2）：

- `pnpm i && pnpm check && pnpm test`：check 六步全通过（dependency-cruiser：`24 modules, 22 dependencies cruised`；密钥扫描 85 个文件），Vitest `13 passed / 35 tests`。
- **反向依赖验收**：临时让 `packages/core/src/index.ts` 重导出 `@zznote/retrieval`，`pnpm check:deps` 与完整 `pnpm check` 都报 `error zz-package-boundary-core: packages/core/src/index.ts → packages/retrieval/src/index.ts`，退出码 1；移除后恢复通过。
- **密钥扫描验收**：写入一个由拼接构造的假凭据探针文件，扫描报 `.secret-probe：疑似GitHub token` 并退出码 1，探针已删除；`tests/secrets.test.mjs` 11 条测试覆盖全部规则的命中与普通源码不误报。
- **Vue lint 配置实测**：临时 `ProbeWidget.vue` 单独 lint 退出码 0，说明 eslint-plugin-vue 的 flat 配置与 TS parser 组合可用。
- `pnpm peers check`：`No peer dependency issues found`。
- `pnpm dev`、`pnpm --filter @zznote/core test` 均正常退出。

依赖许可证与维护状态（`node_modules/<pkg>/package.json` 的 `license` 字段 + `npm view <pkg> time.modified` 实测）：

| 包 | 版本 | 许可证 | 最近发布 |
|---|---|---|---|
| typescript | 6.0.3 | Apache-2.0 | 2026-11-14 |
| @types/node | 22.20.5 | MIT | 2026-10-28 |
| eslint / @eslint/js | 10.14.0 / 10.0.1 | MIT | 2026-11-13 / 2026-07-10 |
| typescript-eslint | 8.72.2 | MIT | 2026-11-11 |
| eslint-plugin-vue | 10.12.1 | MIT | 2026-11-09 |
| globals | 17.14.0 | MIT | 2026-11-01 |
| prettier | 3.10.1 | MIT | 2026-11-12 |
| vitest | 5.1.0 | MIT | 2026-11-02 |
| dependency-cruiser | 18.7.2 | MIT | 2026-11-02 |

全部为允许商用的许可证，均在近一年内发布。理由：类型检查、静态检查、格式化、单元测试、依赖方向守卫、密钥扫描各一项，没有引入运行时依赖，也没有引入任何需要私有源 token 的包。

## 影响

- AGENTS.md 第 2 节状态和第 3 节命令表已按实际修正；README.md 状态行已更新。
- `docs/handbook/01-architecture.md` 中"主进程/preload/worker 用 tsup 构建""CI 跑 gitleaks"留给 M0-02/M0-03 落地，本卡未改手册正文。
- 后续卡需要处理的遗留项：
  - M0-02：确认 Electron 44 内置 Node 版本后决定是否调整 `@types/node`；把 `pnpm dev` 占位换成真实启动；实现 `test:e2e`。
  - M0-03：在 CI 安装并固定 gitleaks 版本，验证 `gitleaks detect --no-banner --redact` 参数；接入打包安全脚本。
  - IDX-01：验证 `@types/node@22` 是否包含 `node:sqlite` 类型，缺则补类型或升级。
  - 各功能卡：接入 `@vitest/coverage-v8` 并设置 core/index/retrieval/importers/platform ≥ 80% 覆盖率阈值；把 `PACKAGE_NAME` 占位导出替换为真实实现；若 editor / preview / exporters / ai / platform 的实际依赖超出本卡假设，先改 `.dependency-cruiser.mjs` 并写 ADR。
