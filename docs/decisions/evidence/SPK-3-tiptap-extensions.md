# SPK-3 证据：Tiptap 3 六类扩展的许可证与公共 npm 可装性

日期：2026-11-14 19:56–20:10 CST。实验在 `/tmp/zz-spike-3/`，**未修改仓库任何文件 / lockfile / .npmrc**，未使用任何 token 或私有源。完整 219 行报告见该目录 `notes.md`（临时产物，不入库）。

## 结论表（版本 / license 均读自 `node_modules/<pkg>/package.json`）

| 能力 | 包名 | 实测版本 | license | 公共 npm | Pro 依赖 |
|---|---|---|---|---|---|
| mathematics | `@tiptap/extension-mathematics` + `katex` | 3.34.0 / 0.18.10 | MIT / MIT | 是 | 无 |
| details | `@tiptap/extension-details` | 3.34.0 | MIT | 是 | 无 |
| table-of-contents | `@tiptap/extension-table-of-contents` | 3.34.0 | MIT | 是 | 无 |
| file-handler | `@tiptap/extension-file-handler` | 3.34.0 | MIT | 是 | 无 |
| drag-handle | `@tiptap/extension-drag-handle` | 3.34.0 | MIT | 是 | 无 |
| emoji | `@tiptap/extension-emoji` | 3.34.0 | MIT | 是 | 无 |
| 核心 | `@tiptap/core` / `starter-kit` / `pm` / `markdown` | 均 3.34.0 | 均 MIT | 是 | 无 |

## 双证据

1. `npm view <pkg> version license dist.tarball publishConfig dependencies peerDependencies --json`：所有 tarball 均为 `https://registry.npmjs.org/...`，`publishConfig` 均为空（唯一含该字段的是 `@floating-ui/dom` 的 `{"access":"public"}`），依赖链无 `@tiptap-pro/*`。
2. 在 `/tmp/zz-spike-3/` 用自己的 `package.json` 实际 `npm install`：`EXIT=0`、`added 84 packages in 36s`，**无 401 / 认证 / ERESOLVE 提示**；再逐包读磁盘上的 version / license / deps / peers / exports。

实际 import（Node ESM 动态 import）成功拿到的导出名：

```
Mathematics
Details / DetailsContent / DetailsSummary
TableOfContents
FileHandler
DragHandle
Emoji
```

esbuild bundle 兜底成功（2.7 MB）。

## 两个工程坑（实测）

1. `katex` latest 是 `0.19.1`，但 mathematics 的 peer 是 `^0.16.4 || ^0.17.0 || ^0.18.0`。`npm install katex@0.19.1 --dry-run` 输出：
   ```
   npm warn ERESOLVE overriding peer dependency
   Could not resolve dependency: peer katex@"^0.16.4 || ^0.17.0 || ^0.18.0" from @tiptap/extension-mathematics@3.34.0
   ```
   npm 自动解析到 `0.18.10`；pnpm 严格模式下必须显式锁 `^0.18.0`。
2. `@tiptap/extension-details@3.34.0` **单包导出 3 个扩展**；独立的 `-content` / `-summary` 包在公共 npm 只有 `2.26.2`（peer 指向 v2 core），v3 不要装。
3. `@tiptap/pm` 无根导出，直接 import 报 `No "exports" main defined`，须按子路径（如 `@tiptap/pm/state`）导入。

## 失败项（如实记录）

`@tiptap-pro/*` 命名空间（6 个能力包 + `@tiptap-pro/core` 等）在公共 npm 全部 404：

```
npm error code E404
'@tiptap-pro/...@*' is not in this registry.
```

这本身即"6 类能力无需私有源 token"的旁证。Vue 变体（`-vue-3` / `-vue-2`）仅 `npm view` 核实，**未 install / import**。

## Tiptap Pro 现状（公开来源）

| 来源 | URL | 结论 |
|---|---|---|
| 2025-06-06 开源公告 | https://tiptap.dev/blog/release-notes/were-open-sourcing-more-of-tiptap | 原文 "No account needed, no restrictions"，10 个原 Pro 扩展转 MIT |
| 新定价公告 | https://tiptap.dev/blog/release-notes/tiptaps-new-pricing-model-is-live | 原文 "…or you use Tiptap OSS and everything is free. No more in-between" |
| 官方功能清单 | https://tiptap.dev/docs/editor/extensions/functionality | 6 类全标 `Open source`，页面无 `Pro` 标签 |
| mathematics 文档 | https://tiptap.dev/docs/editor/extensions/nodes/mathematics | 安装命令 `npm install @tiptap/extension-mathematics katex`，公共源 |

付费项已变成 Cloud 平台功能包（Content AI / Collaboration / Conversion / Documents / Comments / Tracked Changes / Pages / Paste handler），不再是编辑器扩展私有 npm 包。
