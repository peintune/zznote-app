# 0096 MCP 打包产物启动即崩：动态 `import()` 让 zod 被包成懒初始化

- 状态：已接受
- 日期：2026-11-21
- 关联：MCP-04；补充 0032（MCP-01）、0010（SPK-6）；手册 09「测试」

## 背景

`pnpm build` 产出的 `apps/desktop/dist/mcp/zznote-mcp.cjs` 启动即崩：

```
TypeError: Class2 is not a constructor
    at _custom (zznote-mcp.cjs:15448)
    at custom (zznote-mcp.cjs:18081)
    at Object.<anonymous> (zznote-mcp.cjs:97281)
```

外部 Agent 看到的只是 `Connection closed`。`pnpm check`、`pnpm test`、CI 全部通过，因为 `packages/mcp` 的单测直接 import 源码，从不经过 esbuild 打成单个 CJS 之后的形态。MCP-01 记录过一次手动打包冒烟，之后没有自动化检查。

排查起点是 MCP-03 的 ADR 0095 记下的现象：不含 MCP-03 改动的 HEAD 重新构建同样崩溃，主工作区 11 月 20 日的旧产物也崩。

## 根因

esbuild 打 CJS 时，只要某个模块会被动态 `import()` 到，就必须把它连同整条依赖子树包进懒初始化函数（`__esm`），因为动态加载发生在运行时。

`packages/mcp/src/tools-write.ts` 里有一处 `await import('@zznote/core')`（只为取 `writeSnapshot`）。于是 `@zznote/core` 被整体懒包装，而 core 依赖 `@zznote/shared`，shared 依赖 zod，zod 也随之被包成懒初始化。MCP SDK 的 `types.js` 在模块顶层就调用 `z.custom()`，那时 zod 的 `ZodCustom` 还没被赋值（`var` 提升后是 `undefined`），于是 `new Class2(...)` 抛错。

## 证据

对照实验（同一份源码，只改这一处）：

| | 懒初始化包装数（`__esm`） | zod 被懒包装 | 启动 |
|---|---|---|---|
| 原代码 | 144 | 是（`init_schemas2`、`init_zod`） | 崩溃 |
| 改成静态 `import { writeSnapshot }` | 9 | 否 | 握手成功 |

修复后的产物与 `main/index.cjs`、`workers/index-worker.cjs` 一样是 9 个包装。同时在 `/tmp` 里排除过几个猜测，都**不是**原因：打成 ESM 仍崩、关掉 tree-shaking 仍崩、esbuild 元数据里 zod 与 SDK 之间没有 `require-call` 边。曾怀疑过 SDK 的 CJS 入口引入 `zod/v4` 与之有关，实验否定了。

修复后 `packages/mcp/smoke.mjs`（真实 `StdioClientTransport`）通过：列出工具、搜索、读取、越界被拒、标签。

## 决定

1. **把动态 `import('@zznote/core')` 改成文件顶部的静态 `import { writeSnapshot }`。** `tools-write.ts` 本来就静态引用 `@zznote/core` 的 `resolveInVault`，动态引入没有带来任何好处（没有懒加载收益，core 本来就在产物里）。
2. **新增 `tests/mcp-bundle.test.mjs`，把「产物能启动」变成自动检查。** 用与 `build.mjs` 的 `nodeTarget` 相同的参数构建真实入口（约 0.5 秒，不需要先跑完整 `pnpm build`，那还要构建 renderer），起真实子进程，走 stdio 握手、列工具、调一次 `read_note`。它在 `pnpm test` 里运行，CI 因此覆盖。
3. 在 `tools-write.ts` 该处加注释说明为什么必须静态导入，避免有人「优化」回去。

## 备选方案

- **把 zod 与 MCP SDK 设为 external。** 实验证明能启动，但产物不再自包含：`ELECTRON_RUN_AS_NODE` 启动的脚本放在 asar 外（`extraResources`），解析不到 `node_modules`。不选。
- **改用 ESM 产物。** 实验证明动态 `import()` 在 ESM 里不会触发包装，但与「产物必须是 `.cjs`」的既有结论冲突（根 `package.json` 是 `type: module`，见 ADR 0032），且改动面大。不选。
- **在 `build.mjs` 里给 MCP 入口单独配置避免包装。** esbuild 没有这样的开关，包装是动态 `import()` 的必然结果。不选。
- **只靠一条扫描源码的测试，不跑产物。** 扫描只能覆盖 MCP 自己的两个目录，覆盖不到被打进产物的 `core`、`index` 等包里将来新增的动态 `import()`。所以主守卫是启动测试，扫描只是辅助，用来在出问题时直接指出原因。

## 验证

- 新测试在**原代码**上失败：启动测试报 `MCP 进程提前退出（code 1）`并带出 `Class2 is not a constructor`，源码扫描测试指出 `tools-write.ts`；修复后 3 条全部通过。
- 在 `tools-read.ts` 里注入一个动态 `import("node:path")`，源码扫描测试失败并指出该文件；注释里提到 `import('@zznote/core')` 的文字不会误报。
- 修复前后对比同一份源码的三个 Node 产物：`main/index.cjs`、`workers/index-worker.cjs` 在修复前后都没有 zod 懒包装，只有 `zznote-mcp.cjs` 受影响。

## 未验证与限制

- **没有在打包后的 Electron 安装包里运行**（`ELECTRON_RUN_AS_NODE` 启动 asar 外的脚本）。冒烟用的是 `process.execPath`（本机 Node 24），不是 Electron 自带的 Node。两者的 CJS 加载行为在这个问题上应当一致，但没有实测。这与 MCP-01、REL-01 遗留的「签名后启动方式」是同一项人工验证。
- 启动测试没有覆盖「索引已建好时的搜索」，只覆盖握手、工具注册与读取。原因是索引由 App 维护，测试里起 App 不现实。
- 启动测试每次约 0.3 到 0.5 秒构建加子进程启动，已计入 `pnpm test`。
- 我没有查证这个包装行为在 esbuild 其它版本里是否一致，只在仓库锁定的 0.28.2 上验证。

## 影响

- 手册 09「测试」一节把「已落地」的描述更新为：打包产物冒烟现在由 `tests/mcp-bundle.test.mjs` 自动守着。
- ADR 0032 记录的「打包产物冒烟通过」在 MCP-02 合入后曾经不成立，本卡修复。
- 不新增依赖、IPC、错误码、设置项或遥测事件。
