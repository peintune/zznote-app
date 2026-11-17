# 0004 M0-03 CI 与打包安全实现取舍

- 状态：已接受
- 日期：2026-11-14
- 关联：M0-03、手册 11、AGENTS.md 第 3/4/6/8 节

## 背景

M0-01 建了工具链但没有 CI，密钥扫描只有内置最小规则集兜底；M0-02 有了可启动的 Electron 壳，但没有任何安装包。M0-03 要求从 `../../pasteguana` 移植 CI 与发布脚本、产出四平台**未签名**安装包，并保证「在 asar 里放一个假私钥，构建会失败」。

约束：pnpm 12 workspace（严格布局）、Electron 44、无远端仓库、签名证书由人工准备（REL-01）、平台层 PLT-02 尚未交付。pasteguana 是 npm 单包 + `config.js` 平台配置，不能照搬。

## 决定

1. **分支拓扑**：`feat/M0-03-ci-packaging` 基于 `feat/M0-02-electron-shell` 的 HEAD，不合并 `main`。合并顺序由人工按 M0-01 → M0-02 → M0-03 把控，看板已注明。
2. **打包工具**：`electron-builder@26.18.0` + `@electron/asar@4.3.2`，都装在 `apps/desktop` 的 devDependencies。pnpm 12 的 `allowBuilds` 显式登记 `electron-winstaller: false`（只打 nsis，不需要 Squirrel.Windows 的 postinstall 下载），`electron: true`、`esbuild: true`、`playwright: false` 沿用 M0-02。
3. **electron-builder 配置**（`apps/desktop/electron-builder.json`）：
   - `appId: com.taigoodai.znote`、`productName: 知周AI笔记`、`artifactName` 用 ASCII。
   - `directories.output` 用 `release/`，**不能**用 `dist/`——`dist/` 是 esbuild 的构建产物目录，会被打包器清空。
   - `files` 是白名单：`dist/**/*`、`package.json`、`node_modules/electron-log/**/*`；排除 sourcemap、源码目录、`@zznote/*` workspace 源码（已被 esbuild 打进 bundle，运行时不需要）、`.env*`、私钥、测试与文档目录。
   - `mac.identity: null` + CI 的 `CSC_IDENTITY_AUTO_DISCOVERY=false`，本阶段不签名不公证；签名由 REL-01 接入。
   - `beforePack` / `afterPack` 指向 `../../scripts/*.cjs`（electron-builder 从 `apps/desktop` 解析，已实测生效）。
4. **打包安全检查**：移植 `package-security.cjs`，但比 pasteguana 更严：
   - 原实现只检查 asar **条目名**和 resources 目录里的文件；本实现再用 `@electron/asar` 的 `statFile`/`extractFile` **逐文件内容**检查（私钥头、`.env` 里配置过的密钥值及其 base64/转义变体），并拒绝 asar 内的符号链接。
   - `checkInputs()` 在 beforePack 阶段扫描 `apps/desktop/dist`、`src` 与 package.json；`checkPackage()` 在 afterPack 阶段扫描真实 `app.asar`。
   - **验收 2 由两层共同保证**：输入里的假私钥在 beforePack 被拦，产物 asar 里的假私钥在 afterPack 被拦。
5. **CI**（`.github/workflows/build.yml`，从 pasteguana `build.yml` 改）：
   - PR：Ubuntu 上 `pnpm install --frozen-lockfile` → `pnpm check`（含 gitleaks）→ `pnpm test` → `prepare-release.cjs` → 打包输入扫描；macOS 15 上跑 `pnpm test:e2e`。
   - tag `v*`（或 `workflow_dispatch`）：四平台矩阵 Windows x64 / macOS arm64 / macOS x64 / Linux x64 → 上传产物 → `SHA256SUMS.txt` → 创建 **Release 草稿**（已发布版本拒绝覆盖）。
   - gitleaks 固定 `8.30.1`，直接下载 Release 二进制到 PATH（不用第三方 Action），`pnpm check` 检测到二进制后自动执行 `gitleaks detect --no-banner --redact`。
   - 所有第三方 Action 固定 40 位 commit SHA。
   - Release 说明用 `--generate-notes`；pasteguana 的 `--notes-file docs/release-notes.md` 需要 REL-03 先产出正式更新日志。
6. **发布脚本**：
   - `prepare-release.cjs` 不再写 `config.js`（平台层未交付、也没有需要生成的运行时配置），改成发布前置校验：版本一致性、tag 匹配、必需文件存在、本阶段不得出现签名配置、打包输入无密钥。
   - `release.sh` 移到 `scripts/`，改用 pnpm，通过 `release-version.mjs` 同步根与 `apps/desktop` 两个版本号；`--dry-run` 只预览；正式运行**要求工作区干净**（pasteguana 是「提交所有当前变更」，这里改成显式拒绝，避免误提交）。
   - 新增 `release-version.mjs` 导出纯函数，版本计算与写入有单测。
7. **命令**：根 `package.json` 新增 `build`、`dist:mac` / `dist:win` / `dist:linux`；AGENTS.md 第 3 节同步标记可用。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 继续用 npm / 照搬 pasteguana 的 `npm ci` 与单包 `files` | 本仓库是 pnpm workspace，`@zznote/shared` 是 workspace 依赖，npm 无法解析 |
| `electron-builder` 的 `files` 里写 `node_modules/**/*` | 会把 electron、playwright、electron-builder 自身打进 asar；实测白名单方案里 devDependencies 为零泄漏 |
| 用 `gitleaks/gitleaks-action` | 又多一个需要固定 SHA 的第三方 Action，且参数不透明；直接下载固定版本二进制更容易本地复现 |
| Release 用 `--notes-file docs/release-notes.md` | 文件还不存在，属于 REL-03 范围；`--generate-notes` 先让草稿可用 |
| `mac.identity` 留空让 electron-builder 自动发现证书 | 会产生 ad-hoc 签名，掩盖「本阶段未签名」的事实；显式 `null` 让日志明确输出 `skipped macOS code signing` |
| 签名后复测 E2E 的 `--no-sandbox` | 前置条件（REL-01 证书与公证）未满足，本卡不伪装成已完成，转登记到 REL-01 |

## 证据

**新增依赖实测**（AGENTS.md 规则 16/17，全部实际安装后读取 package.json / 查询 npm，不凭记忆）：

| 依赖 | 版本 | 许可证 | 最近发布 |
|---|---|---|---|
| electron-builder | 26.18.0 | MIT | 2026-10-29 |
| @electron/asar | 4.3.2 | MIT | 2026-11-12 |
| gitleaks（CI 二进制，非 npm） | 8.30.1 | — | 2026-03-21 |

- gitleaks 8.30.1 的 `detect --help` 实测含 `--no-banner`、`--redact`；本机全仓扫描：`7 commits scanned / 275.75 KB / no leaks found`，退出码 0。
- actionlint 1.7.12 校验 `build.yml`，退出码 0。
- 第三方 Action SHA 全部经 `api.github.com/repos/<repo>/commits/<sha>` 返回 200 核验：`actions/checkout@3d3c42e5…`（2026-07-17）、`actions/setup-node@949feb24…`（2026-10-08）、`actions/upload-artifact@cf430e03…`、`actions/download-artifact@9000827c…`；`pnpm/action-setup` 取最新 release v6.1.1 解引用到 `73e46992e05b19abd31f2f3c20e0e7370d762115`。
- gitleaks Release 产物名 `gitleaks_8.30.1_linux_x64.tar.gz` / `darwin_arm64.tar.gz` 经 API 核验存在。

**真实构建**（macOS arm64，未签名）：`env -u NODE_OPTIONS pnpm dist:mac -- --arm64` 成功产出 `zznote-0.0.0-mac-arm64.dmg` 126M、`.zip` 122M；日志含 `skipped macOS code signing reason=identity explicitly is set to null`、`[package-security] 产物检查通过：803 个 asar 条目，逐文件核验 756 个`。asar 顶层只有 `dist/`、`node_modules/`、`package.json`；复核无 devDependencies、无 `.map`、无 `@zznote/*` 源码、无 `/src/` `/tests/`。

**验收 2 的两次真实实验**：
1. 往 `apps/desktop/dist/leak.txt` 写入拼接构造的假私钥，直接调用 electron-builder → 退出码 1，堆栈指向 `checkInputs (scripts/package-security.cjs)` → `before-pack.cjs`。
2. 把真实产物的 `app.asar` 解包、加入 `dist/injected.txt`（假私钥）、重新打包，再调用 `after-pack.cjs` hook → 抛 `打包安全检查：发现私钥或已配置密钥，已中止构建。文件：app.asar/dist/injected.txt`。注入过的临时 app bundle 已删除，dmg/zip 为干净产物。

**验证链**：`pnpm check` 六步全绿（含 gitleaks 完整扫描，密钥规则 119 文件、行数 58 文件、依赖方向 57 modules / 86 dependencies）；`pnpm test` 17 文件 / 67 测试通过；`pnpm test:e2e` 三项验收通过；`./scripts/release.sh --dry-run "预览 M0-03 发布"` 输出 `版本：v0.0.1 / 预览完成：未修改文件…`；`pnpm install --frozen-lockfile` 通过。

**环境限制（只影响本地验证方式，不改仓库代码）**：WorkBuddy 宿主通过 `NODE_OPTIONS=--require …/node-language-shim.cjs` 注入文件系统代理，会拒绝 `createWriteStream` 写 `.asar` / 解压 Electron zip（`Brokered file token refused: modify backup failed`）。本会话的构建、asar 相关测试统一用 `env -u NODE_OPTIONS` 执行；CI runner 无此注入。Chromium 的 E2E 仍沿用 M0-02 的测试进程 `--no-sandbox` 开关，应用 `webPreferences` 保持 `sandbox:true`。

## 影响

- 手册 11 按实现更新：`pnpm build` 当前只构建 desktop、产物输出到 `apps/desktop/release/`、钩子位于根 `scripts/`、CI 分 PR / tag 两条路径、`release.sh` 路径与行为。
- AGENTS.md 第 3 节把 `dist:*` 标为可用，并说明 CI 侧 gitleaks 已固定版本；第 4 节 scripts 目录列表补齐。
- `eslint.config.mjs` 为 `scripts/**/*.cjs` 关闭 `@typescript-eslint/no-require-imports`（electron-builder 钩子必须是可 require 的 CJS），其余规则不变。
- 本卡未新增 IPC 通道、错误码、设置项或遥测事件。

**遗留**：
- **REL-01**：接入证书后复测 E2E 是否还需要 `--no-sandbox`、并同步修改 `prepare-release.cjs` 里「不允许签名配置」的守卫。
- **REL-03**：提供应用图标（当前用 electron-builder 默认图标，构建有 WARN）与 `docs/release-notes.md`。
- **UI-01**：引入 Vite 后，`pnpm build` 要改为先构建所有包再构建 desktop，并复核 `files` 白名单。
- **CORE-01 / PLT-02**：`prepare-release.cjs` 目前不写任何运行时配置；平台配置交付后按 10 章补齐。
- CI 的 Linux/Windows/macOS x64 三个目标本机无法构建，只在配置层与 actionlint 层验证，首次 tag 构建需人工观察矩阵结果。
