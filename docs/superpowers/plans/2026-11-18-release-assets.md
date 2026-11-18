# Release Assets Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** 安装包直接上传 Release 草稿，不使用 Actions artifact 中转。

**Architecture:** 一个 Node 脚本封装草稿准备、按平台上传和汇总校验和。工作流通过准备任务输出共享 tag，构建成功后再完成校验和。

**Tech Stack:** Node 24、gh CLI、GitHub Actions、Vitest。

**Spec:** ../specs/2026-11-18-release-assets-design.md

## Global Constraints

- 仅构建 macOS arm64/x64 与 Windows x64；只创建草稿，正式发布由人工操作。
- 不新增依赖，不清理远程历史 artifacts；新流程不使用 Actions artifact 存储。

## Review Focus

- 已发布版本：准备、上传、汇总都拒绝修改。
- 接口失败：保留错误，不创建另一个草稿。
- 部分构建失败：缺少安装包时不上传完整校验和。
- 重跑：草稿同名资产可替换，旧校验和先失效。
- 手动分支构建：独立 tag，target 固定当前 SHA。

## Task 1: 草稿资产传输

**Files:** scripts/release-assets.mjs、tests/release-assets.test.mjs

**Interfaces:** `releaseContext(env, version)`；`prepareDraft(context, gh)`；`uploadInstallers(context, platform, arch, directory, gh)`；`finalizeDraft(context, directory, gh)`。

- [x] 写失败测试：版本与预览上下文、草稿创建/复用、拒绝已发布/API 错误、平台文件上传、五文件校验和、缺失产物。
- [x] 运行测试确认失败，再实现脚本；测试在内存远程边界和临时安装包目录中执行真实传输决策及 SHA256 计算。
- [x] 更新工作流依赖、权限、tag 输出，移除 upload/download-artifact；同步 CI 测试和发布手册，记录 ADR。
- [x] 运行相关测试、pnpm check、pnpm test；解析 YAML 并检查任务连接与权限；不提交、不推送或真实上传。

## 验证记录

- 独立复核提出两项 P2：单独重跑时旧校验和未失效、全量 Release 历史可能超过 CLI 输出缓冲。已补回归并修复。
- 重跑的三条回归先失败再通过；真实 gh CLI 对本机多页、大于 1 MiB 的 API 响应执行分页筛选通过。
- 发布相关 4 文件、39 测试通过；全仓 132 文件、1921 测试通过；pnpm check 六步通过，发布前置检查通过。
- 工作流 YAML、任务依赖、写权限范围、三个构建目标已验证。远程上传需提交后首次 CI 实跑，本次未访问 GitHub 进行写操作。
