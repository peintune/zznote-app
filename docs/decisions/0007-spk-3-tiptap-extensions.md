# 0007 SPK-3 Tiptap 3 扩展：六类全部使用官方 MIT 包，不引入 Pro

- 状态：已接受
- 日期：2026-11-14
- 关联：M0-04 / SPK-3，手册 `04-editor.md` 第 9 行、12 的 ED-01 / ED-04、`13-legacy.md` S1

## 背景

手册 04 第 9 行声称「不再依赖 Tiptap Pro。数学公式、详情块、目录、文件拖放、拖拽手柄等扩展，已知在 Tiptap 3 里已经开源（MIT）；**需验证**，如果某个扩展仍然收费，就自己实现」。旧仓库泄露过 Tiptap Pro token（13-legacy S1，吊销事项仍挂在 STATUS「需要人处理」），规则 8 明确禁止依赖需要私有源 token 的包，规则 17 要求安装实测。

## 决定

1. **手册 04 第 9 行的断言成立且范围更宽**：6 类能力（mathematics、details、table-of-contents、file-handler、drag-handle、emoji）在 Tiptap 3 中均为 **MIT 开源、公共 npm 直接可装、无 `@tiptap-pro` 依赖、不需要任何 token 或私有源**。全部**直接用官方包，不需要自己实现**（自研粗估 15–25 人日且需长期维护）。
2. 依赖统一锁 Tiptap **3.34.0** 系列（core / pm / starter-kit / markdown 及各 extension 同版本，peer 要求精确一致）：
   - 数学公式：`@tiptap/extension-mathematics@3.34.0` + `katex`，**显式锁 `^0.18.0`**（实测 0.18.10 可用）。
   - 详情块：`@tiptap/extension-details@3.34.0`，单包导出 `Details` / `DetailsContent` / `DetailsSummary`；**不要**装独立的 `-content` / `-summary` 包（公共 npm 只有 2.26.2，peer 指向 v2 core）。
   - 目录：`@tiptap/extension-table-of-contents@3.34.0`；文件拖放：`@tiptap/extension-file-handler@3.34.0`。
   - 拖拽手柄：`@tiptap/extension-drag-handle@3.34.0`（Vue 用 `-vue-3` 变体）；emoji：`@tiptap/extension-emoji@3.34.0`。
   - `@tiptap/pm` 无根导出，必须按子路径导入（如 `@tiptap/pm/state`）。
3. **仍然不引入任何 `@tiptap-pro/*` 包**；旧仓库泄露 token 的吊销事项仍由人处理（STATUS 待办），不因本卡结论而关闭。

## 备选方案

| 方案 | 不选的原因 |
|---|---|
| 自己实现 6 类扩展 | 官方包全部 MIT 且实测可 import；自研约 15–25 人日，还要长期跟进 Tiptap 版本 |
| 继续用 Tiptap Pro 私有源 | 规则 8 明令禁止；实测 `@tiptap-pro/*` 在公共 registry 全部 `E404` |
| 装 `@tiptap/extension-details-content` / `-summary` | 公共 npm 只有 2.26.2（无稳定 3.x），与 v3 core peer 冲突 |
| `katex@latest`（0.19.1） | 超出 mathematics 的 peer `^0.16.4 \|\| ^0.17.0 \|\| ^0.18.0`，实测 `ERESOLVE overriding peer dependency`；pnpm 严格模式下会失败 |

## 证据

全部原始输出见 [`evidence/SPK-3-tiptap-extensions.md`](evidence/SPK-3-tiptap-extensions.md)。

- 双证据：`npm view <pkg> version license dist.tarball publishConfig dependencies peerDependencies --json`（tarball 全为 `registry.npmjs.org`，`publishConfig` 为空，依赖链无 `@tiptap-pro/*`）+ 在 `/tmp/zz-spike-3/` 用自己的 `package.json` 实际 `npm install`（`EXIT=0`、`added 84 packages in 36s`、无 401 / 认证提示）+ 逐包读磁盘 `package.json`。
- 版本/许可证表：6 类扩展与 4 个核心包全部 **3.34.0 / MIT**；`katex` 0.18.10 / MIT。
- 实际 import 成功拿到的导出：`Mathematics`、`Details`/`DetailsContent`/`DetailsSummary`、`TableOfContents`、`FileHandler`、`DragHandle`、`Emoji`；esbuild bundle 兜底成功（2.7 MB）。
- 公开网页核实：Tiptap 2025-06-06 开源公告原文 "No account needed, no restrictions"（10 个原 Pro 扩展转 MIT），新定价公告 "…or you use Tiptap OSS and everything is free. No more in-between"，官方功能清单 6 类全标 `Open source`。付费项已改为 Cloud 平台功能包（Content AI / Collaboration / Conversion / Documents / Comments / Tracked Changes 等），不再是编辑器扩展私有 npm 包。

## 影响

**对手册 `04-editor.md` 第 9 行的修改建议**（本卡范围不含手册，留给 ED-01 落地时执行）：删掉「已知…**需验证**…如果某个扩展仍然收费，就自己实现」，改成带实测证据的确定表述，并把上面第 2 点的包名/版本/两个坑写进手册。可在同节补一句：「`@tiptap/markdown@3.34.0` 也是 MIT 公共包，定价页的 `Markdown export` 属于 Conversion 云服务，与本包无关」（与 ADR 0006 呼应）。

**对其他卡**：ED-01 / ED-04 可直接按上表列依赖；`drag-handle` 的 peer 链会带进 `@tiptap/y-tiptap`、`@tiptap/extension-collaboration`、`@floating-ui/dom`（实测均 MIT / 公共源），需在 ED-04 复核打包体积；Vue 3 变体 `-vue-3` 本次只做了 `npm view` 核实，**未 install/import**，ED-04 接入前必须补一次真实导入验证。

## 遗留与风险

- `@tiptap-pro/*` 在公共 npm 的 404 已如实记录；这不能替代「吊销旧 token」这件人工事项。
- Tiptap 版本升级时 peer 要求精确同版本，升级必须整组一起升并复测。
- `katex` 的 peer 范围与 `latest` 不一致，需在 lockfile / 依赖清单里显式固定。
