# 11 构建、签名、CI、发布、更新

## 构建

- `pnpm build`：构建 desktop（M0-03 阶段用 esbuild 产出主进程、preload、renderer；其余包是源码直出的占位实现）。UI-01 引入 Vite 后改为先构建所有包再构建 desktop。
- `apps/desktop/scripts/build.mjs` 通过 esbuild 构建 Node 入口，通过 Vite Node API 构建 renderer，避免依赖 Unix/Windows 不同的 `.bin` 启动脚本。
- `pnpm dist:mac` / `dist:win`：先 `pnpm build`，再调用 electron-builder；产物输出到 **`apps/desktop/release/`**（不能与 esbuild 的 `dist/` 混用）。基础配置在 `apps/desktop/electron-builder.json`，macOS 通过 `electron-builder.cjs` 根据环境选择签名/公证；使用 `files` **白名单**，排除 tests、eval、fixtures、`.env`、源码映射文件，以及已被 bundle 的 `@zznote/*` workspace 源码。
- `beforePack` / `afterPack`：钩子在根 `scripts/`，调用 `scripts/package-security.cjs`（移植自 pasteguana）。除了扫描条目名与 resources 目录，还会用 `@electron/asar` 逐文件检查 **asar 内的内容**（私钥、.env 里出现过的密钥值及变体）并拒绝符号链接。
- **不要求代码混淆**。旧版的 javascript-obfuscator 去掉，它会拖慢性能，也挡不住破解；授权安全依靠服务端签名。
- **不允许出现"按平台手工改源码再打包"**（旧版 main.js 里的那种注释）。平台差异一律用 `process.platform` 判断，或者放进构建配置。

## 产物

| 平台 | 目标 | 架构 |
|---|---|---|
| macOS | dmg + zip | arm64、x64（分别打包） |
| Windows | nsis（安装版）+ portable（可选） | **x64**（旧版只有 ia32，要改）；arm64 尽力支持 |

- appId 沿用 `com.taigoodai.znote`，保证系统把新旧版本识别为同一个应用。productName 用"知周AI笔记"。
- macOS 应用包和 Windows 安装包共用 `apps/desktop/resources/icon.png` 中的青瓷墨绿品牌图标。开发版窗口也使用此图标。Windows 安装时创建桌面快捷方式，主进程使用安装包的应用标识关联任务栏图标。
- 发布范围为 macOS 与 Windows，不构建或上传 Linux 安装包。
- macOS 无证书时使用 `identity: "-"` 显式生成 ad-hoc 内部测试包，并保留 hardened runtime。`identity: null` 会跳过签名，不能作为可启动签名的替代。ad-hoc 专用 entitlements 提供 library-validation 例外；正式签名使用不含该例外的 entitlements。所有 macOS 构建都必须通过 `codesign --verify --deep --strict`。
- **需验证**：新版改用 `com.taigoodai.znote` 后，userData 目录名是否和旧版一致。旧数据的检测见 10。

## 签名和公证（人工准备证书，CI 使用）

- macOS：Developer ID Application 证书，开启 hardenedRuntime；证书与 Apple 公证凭据传给实际运行 builder 的步骤。凭据齐全时由 electron-builder 在生成 DMG/ZIP 前公证并 staple，避免只给输出目录里的 app 附加票据、安装包内却还是旧副本。没有证书时的 ad-hoc 包不具备 Developer ID/公证信任，正式对外分发仍需人工配置证书与 Secrets。
- Windows：EV 或 OV 代码签名证书（也可以用 Azure Trusted Signing），用 electron-builder 的 `signtoolOptions` 或自定义 sign 脚本。
- 证书和密码都放在 GitHub Secrets，**不进仓库**。

## CI（.github/workflows，从 pasteguana build.yml 改）

1. 每个 PR 都跑：`pnpm install --frozen-lockfile`、`pnpm check`（类型检查、lint、依赖方向、固定版本 gitleaks）、`pnpm test`、`prepare-release.cjs` 与打包输入扫描，再在 macOS 15 上跑 Playwright 端到端冒烟测试。
2. 推送 tag `v*` 时（或手动 `workflow_dispatch`）：检查通过后先准备 **GitHub Release 草稿**，macOS arm64、macOS x64、Windows x64 并行构建并直接上传安装包到草稿；五个安装包齐全后，从草稿下载并生成 `SHA256SUMS.txt`，再上传到同一草稿。安装包不经过 Actions artifacts，不占该项存储配额。签名公证由 REL-01 接入；正式发布仍由人工操作。
3. 第三方 Actions 都固定到具体 commit SHA（照搬 pasteguana 并逐个经 GitHub API 核验，见 ADR 0004）。
4. `scripts/release.sh`（移植）：检查待提交文件名、工作区是否干净、发布前置条件，然后同步两个 package.json 的版本号、打 tag、原子推送；支持 `--dry-run`。
5. `scripts/release-assets.mjs` 负责草稿准备、按平台上传与校验和汇总。版本 tag 使用 `v<版本号>`；手动分支构建使用独立的 `build-<run_id>` 预览草稿，并固定到本次提交 SHA。已发布版本拒绝覆盖；重跑复用草稿、替换同名资产，并先撤下旧校验和。部分构建失败时草稿可保留已完成的安装包，但不生成完整校验和，需等待工作流成功后再人工发布。

## 更新

- **新版**：沿用平台方案。客户端启动后每 6 小时查询一次 `/platform/zznote/updates/latest`，有新版本时在设置和标题栏显示提示，用户点击后下载。下载地址用 GitHub Release 或 OSS 镜像（国内用户访问 GitHub 慢，建议发版脚本同时上传到 OSS）。
- **自动更新（可选，v3.1）**：签名配置好以后，再接入 electron-updater 做静默更新，写 ADR。
- **旧版用户升级到 v3**：旧版通过 electron-updater 查询 OSS 地址 `https://zz-public.oss-cn-shanghai.aliyuncs.com/upgrade/latest*.yml`。在这个地址放上新版的安装包和 yml，就能把旧用户带到 v3。前提是：
  - 新版的 mac 安装包必须已签名，否则旧版的 updater 会校验失败；
  - Windows 上旧版是 ia32，新版是 x64，**需验证** nsis 能否跨架构覆盖安装。不能的话，就在 v2.x 最后发一个"引导下载新版"的版本。
  - 这一步由人工执行，在 M5 进行。
- 发布公告：通过平台的 `/announcements` 获取。
