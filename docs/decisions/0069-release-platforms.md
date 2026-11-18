# 0069 发布范围限定为 macOS 与 Windows

- 状态：已接受
- 日期：2026-11-18
- 关联：M0-03、手册 00/11/12

## 背景

Linux AppImage 构建因默认可执行文件名包含 `@` 失败。用户明确要求不打包 Linux，只发布 macOS 和 Windows。

## 决定

发布矩阵保留 macOS arm64、macOS x64、Windows x64。移除 Linux 构建任务、`dist:linux` 命令及 electron-builder 的 Linux 目标配置。

Release 上传与 `SHA256SUMS.txt` 仅收集 `.exe`、`.dmg`、`.zip`，避免不存在的 Linux 产物通配符导致校验和步骤失败。检查与单元测试仍可在 Ubuntu runner 上运行。

## 备选方案

修复 AppImage 命名并补齐 deb 元数据会继续维护用户不需要的发布目标，因此不采用。

## 影响

同步 CI 配置测试、Agent 命令说明、产品范围、发布手册与路线图。ADR 0004 中的四平台构建记录作为历史交付证据保留；当前发布范围以本决定为准。
