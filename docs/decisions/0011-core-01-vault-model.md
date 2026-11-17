# 0011 CORE-01 笔记库模型：双重路径守卫、原子写与冲突协议、回收站注入

- 状态：已接受
- 日期：2026-11-14
- 关联：CORE-01，手册 `03-storage.md`，AGENTS.md 规则 9/10/11/12、第 4 节依赖方向，ADR 0003（M0-02 的 vault 环境变量注入口）

## 背景

M0-02 只留了 `ZZNOTE_VAULT_ROOT` 环境变量注入口，`zznote-file://vault/` 直接读这个变量。CORE-01 要把手册 03 的「文件操作」落地：打开/新建/关闭多个笔记库、`resolveInVault` 守卫、原子写入与外部修改冲突检测、增删改查与移动回收站、frontmatter 原文保留、双链标签解析、chokidar 监听。约束是 `packages/core` **必须纯 Node**（MCP 进程、索引 worker、评测脚本复用），且「绝不静默覆盖用户文件」「删除走系统回收站」。

手册没写清楚的三点需要自己定：目标文件尚不存在时怎么做 realpath、编辑器用什么凭据判断「外部改过」、纯 Node 包怎么走系统回收站。

## 决定

1. **`resolveInVault` 是所有文件 API 的唯一入口，做两层检查**：先词法规范化（拒绝绝对路径、`..` 段、反斜杠、NUL）与 `root + sep` 前缀检查；再 realpath 检查。关键点是**目标不存在时逐级向上找存在的祖先目录并 realpath 它**，再拼回剩余段——否则 `vault/指向外部的链接/new.md` 会因为 `realpath(target)` 抛 ENOENT 而绕过符号链接守卫。
2. **原子写入**：同目录写 `.${文件名}.zznote-tmp-<12位随机hex>`（`wx` 独占）→ `fsync(文件)` → `rename` → `fsync(目录)`；任何步骤失败都清理临时文件，目标保持原样。崩溃残留由 `cleanupTempFiles()` 按命名模式清理，绝不碰用户文件。
3. **冲突检测用内容 hash，不用 mtime**：`read()` 返回 `FileVersion { hash, mtimeMs, size }`；`write()` 必须带 `expected`（`null` = 新建、对象 = 基于读到的版本）。hash 不一致 → `ZZ_EXTERNAL_CONFLICT`；文件被外部删除 → `ZZ_FILE_NOT_FOUND`；未带 `expected` 且文件已存在 → `ZZ_ALREADY_EXISTS`。只有用户明确选择「覆盖」时传 `force: true` 才跳过。mtime 只作辅助证据（文件系统精度差异不算内容变化）。
4. **保留原文件换行风格**：`preserveLineEndings()` 把新内容的 LF 换回原文件的 CRLF，避免规则 11 的「打开 → 不编辑 → 保存」被换行改写破坏；`preserveNewline: false` 可显式关闭。
5. **frontmatter 用「值区域替换」而非重新序列化**：`yaml` 的 `Document` 给出顶层 Pair 的 `value.range`，只替换约定字段的值区域，值用 `JSON.stringify`（JSON 是 YAML 1.2 合法子集，单行、无缩进污染）。未识别字段、注释、块结构、分隔符与正文逐字节不变；只有文件原本没有 frontmatter 时才新建；YAML 不是映射时拒绝改写，不破坏用户文件。不自动写 `id`。
6. **双链/标签用等长空白掩码**：先把围栏代码块与行内代码替换成等长空白再跑正则，offset 仍可切回原文取 `raw`。代码块里的 `[[x]]` / `#x` 不算链接标签；frontmatter 的 `tags` 与正文标签合并返回。
7. **删除通过 `TrashFn` 注入**：桌面主进程注入 Electron 官方 `shell.trashItem`；纯 Node 进程与 E2E 用 core 的 `.zznote/trash/` 兜底（手册 03 的「保留位置」）。未注入实现时抛 `ZZ_TRASH_UNAVAILABLE`，**绝不退化成 `rm`**。
8. **多笔记库注册表**：`VaultRegistry` 管内存状态（打开/新建/切换/关闭/序列化），宿主把 `toState()` 原子写到 `userData/vaults.json`（只写 userData，不写笔记库）。`create()` 只建目录与 `.zznote/`，不写 `config.json`（设置项属于 UI-01）。`zznote-file://vault/` 的根改由 `activeVaultRoot()` 提供；M0-02 的 E2E 环境变量注入口保留为启动时的初始笔记库。
9. **依赖与工程门槛**：`chokidar` 6.0.0（监听）、`yaml` 2.9.1（解析）、`@vitest/coverage-v8` 5.1.0（覆盖率）。chokidar 6 要求 Node ≥22.22，因此根 `engines` 与 AGENTS.md 从 `>=22.13.0` 提升到 `>=22.22.0`（CI 与 Electron 44 内置 Node 24 均满足）。`pnpm test` 改为 `vitest run --coverage` 并设 core 四项阈值 ≥80%，CI 无需改 workflow。

## 备选方案

| 方案 | 结果 |
|---|---|
| `trash` 10.1.1（MIT） | 实测：macOS 分支调用随包分发的**预编译二进制** `macos-trash`；默认 `glob: true` 会把含 `*`、`[]` 的用户路径当通配模式；临时 HOME 重定向实验中文件消失但 `.Trash` 与 XDG 目录都找不到落点（GUI/权限依赖）。体积与跨平台风险大于收益，改注入 `shell.trashItem` |
| core 直接 `import { shell } from 'electron'` | 违反纯 Node 约束，会被 `zz-no-electron-in-pure-node-packages` 拦下（MCP/评测脚本无法复用） |
| `chokidar` 4.0.3 | engines 宽松，但最后发布 2024-12-18，超出规则 16 的「最近一年维护」；5.0.0 也近一年。选 2026-10-19 的 6.0.0，实测 `watch` / `ignored` / `awaitWriteFinish` / `close` / `ready` 可用 |
| `gray-matter` 或 `YAML.stringify(doc)` 回写 frontmatter | 会重排 YAML、丢注释与未知字段格式，违反规则 10；改为按 Pair.value.range 精确切片 |
| `fs.writeFile` 直接覆盖 | 非原子、掉电/被 kill 会留半截文件，违反规则 9 |
| 只用 `path.resolve` 词法前缀检查 | 符号链接文件、符号链接父目录、不存在目标都会绕过，实测已构造出逃逸路径 |
| 用 mtime 判冲突 | `touch` 会误报；hash 才能表达「内容被外部改过」 |
| 覆盖率只加 `test:coverage` 命令、不进 `pnpm test` | 阈值容易在 CI 里被绕过；直接接进 `pnpm test`，一次运行同时跑测试与阈值 |

## 证据

**依赖实测**（仓库内 `node_modules/*/package.json` 实际读取 + `npm view time.modified` 查询，2026-11-14）：

| 包 | 版本 | 许可证 | engines | 最近发布 |
|---|---|---|---|---|
| chokidar | 6.0.0 | MIT | ≥22.22 | 2026-10-19 |
| yaml | 2.9.1 | ISC | ≥14.6 | 2026-09-11 |
| @vitest/coverage-v8 | 5.1.0 | MIT | — | 2026-11-02 |
| trash（未采用） | 10.1.1 | MIT | ≥20 | 2026-02-25 |

- Node 宿主 v22.22.2、CI 与 Electron 44 内置 Node 24.22.2；`pnpm install --frozen-lockfile` 通过。
- 临时目录实测：chokidar 6 忽略 `.zznote` 后只投递 `add b.md`；`yaml` 的 `Pair.value.range` 可精确定位；`trash` 在临时 HOME 下文件消失但回收站目录为空（判定不适合自动化环境）。

**三条验收**：

1. 路径守卫：`packages/core/tests/paths.test.ts` 覆盖 7 类不安全相对路径、绝对路径、符号链接文件、符号链接目录新建文件、库内合法链接；E2E 里 `vault.readFile('../outside.txt')` 与 `escape-link.txt` 均返回 `ZZ_PATH_OUTSIDE_VAULT`。
2. 冲突检测：单测「外部改写 → `ZZ_EXTERNAL_CONFLICT` 且磁盘内容不变 → `force` 才写入」+ E2E 同链路（读取 version → 外部改写 → 保存被拒 → 显式覆盖成功）。
3. kill 不产生半截文件：`atomic-crash.test.ts` 用 esbuild 现场打包 `atomic-write.ts` 成 CJS，子进程在 `onBeforeRename` 里写 marker 后 `process.kill(pid,'SIGKILL')`；父进程确认退出信号为 `SIGKILL`、目标仍是 200 行完整原文、只剩 1 个临时文件，`cleanupTempFiles` 清理后目标不变。

**其余验证**（提交前快照）：

- `pnpm test`：25 文件 / 140 测试通过；core 覆盖率 **语句 92.18% / 分支 83.87% / 函数 93.24% / 行 97.16%**，四项均过 80%。
- `pnpm test:e2e`：M0-02 三项 + CORE-01 四组（路径守卫、冲突、新建/协议/回收站、多笔记库切换）全通过。
- `pnpm check` 六步全绿：类型检查两个 project、ESLint、Prettier、依赖方向（83 modules / 197 dependencies）、78 个源码文件行数上限、gitleaks 12 commits / 467KB `no leaks found` + 153 文件内置规则。
- frontmatter 逐字节测试：未知字段、注释、CRLF、多键替换、无 frontmatter 新建、非法 YAML 拒绝改写共 9 例。
- **打包回归**：`pnpm dist:mac -- --arm64` 成功产出未签名 dmg/zip；`beforePack` 检查 26 个输入文件、`afterPack` 检查 **994 个 asar 条目 / 921 个文件**（M0-03 时为 803 / 762，增量来自 core 与 chokidar/yaml 被打进主进程 bundle），`skipped macOS code signing`。core 是源码级 workspace 依赖，被 esbuild 打进 `dist/main/index.cjs`，因此 `electron-builder.json` 的 `files` 白名单不需要新增 `node_modules` 条目。

## 影响

- **手册 03 已按实现更新**（本卡行为变更）：文件操作一节补双重守卫、临时文件命名、冲突协议、TrashFn 注入；新增「实现约定」小节记录注册表、frontmatter 策略、监听忽略规则与错误码。
- **登记项**：`packages/shared/src/errors.ts` 新增 6 个错误码（`ZZ_VAULT_NOT_FOUND` / `ZZ_FILE_NOT_FOUND` / `ZZ_ALREADY_EXISTS` / `ZZ_EXTERNAL_CONFLICT` / `ZZ_TRASH_UNAVAILABLE`，`ZZ_PATH_OUTSIDE_VAULT` 复用）；`ipc.ts` 新增 11 个 `vault.*` zod 契约；`preload-api.ts` / `preload/index.ts` 增加 `window.zz.vault` 白名单方法；`apps/desktop/package.json` 增加 `@zznote/core` 依赖。
- **接线**（最小改动，逻辑都在 `apps/desktop/src/main/vault*.ts`）：`main/ipc.ts` 支持 async 处理器与 `registerIpc(extra)`，启动时校验每个登记通道都有处理器；`main/index.ts` 在 ready 后初始化注册表；`paths.ts` 的 `vaultRoot()` 委托注册表。
- **对后续卡**：IDX-01 直接订阅 `watchVault()` 投递增量事件，并在删除时清理索引；CORE-02 复用 `parseLinks()` 做重命名引用更新；ED-01 用 `FileVersion` 做冲突对话框；UI-01/UI-02 做笔记库选择、文件树与冲突三选项；ED-06 用 `.zznote/history/`；MCP-01 在纯 Node 进程里注入自己的 `TrashFn`。

## 遗留与风险

- **未做真实系统废纸篓 GUI 冒烟**：E2E 为避免污染用户废纸篓使用 `.zznote/trash/` 兜底，生产路径 `shell.trashItem` 只验证了 Electron 44 的类型与注入链路。REL-01 / UI-02 在签名后的真实桌面环境需实调一次。
- `Vault.move` 的 `EXDEV` 跨设备分支是保守实现（复制后删除），本机同卷未触发；Windows 跨盘移动需补测。
- `Vault.read` 以 UTF-8 读取，二进制文件应走 `zznote-file://`（ED-03 / PV-01 范围）。
- `.zznote/config.json` 未创建，笔记库级设置项由 UI-01 设置页登记后再写。
- chokidar 6 发布不足一月，Electron 大版本升级时需复测其原生监听后端；`engines` 提升后，若有人用 Node 22.13~22.21 会装不上（CI 与 Electron 内置版本均不受影响）。
- 本卡未实现手册 03 的「历史版本」「重命名自动更新引用」「旧版 .tnote 迁移」，分别属于 ED-06 / CORE-02 / IMP-03。
