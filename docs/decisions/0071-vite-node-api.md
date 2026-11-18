# 0071 renderer 构建改用 Vite Node API

- 状态：已接受
- 日期：2026-11-18
- 关联：UI-01、M0-03、手册 11

## 背景

Windows CI 执行 `pnpm dist:win` 时，构建脚本直接 spawn `node_modules/.bin/vite`，因 Windows 的启动 shim 与 Unix 不同而报 ENOENT。

## 决定

沿用已安装 Vite 的 `build()` Node API，显式传入原有 `vite.config.ts` 和 warn 日志级别。主进程等入口继续由 esbuild 构建，不再为 renderer 创建 CLI 子进程。

## 备选方案

按平台拼接 `.cmd` 并启用 shell，或查找内部 CLI 文件再通过 Node 启动，都增加了启动适配；已有公开 Node API 可直接完成同一构建。

## 证据与影响

已验证安装的 Vite 8.3.8 导出 `build` 函数。`tests/desktop-build.test.mjs` 使用真实 esbuild/Vite，在无 `.bin` shim 的临时项目中运行完整构建脚本：修复前稳定复现 ENOENT，修复后四个 CJS 入口与 renderer HTML 均生成。完整 `pnpm build` 通过；Windows 安装包仍需由 Windows CI 实跑验证。
