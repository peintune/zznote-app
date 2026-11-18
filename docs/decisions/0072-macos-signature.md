# 0072 修复 macOS 安装包的无效签名

- 状态：已接受
- 日期：2026-11-18
- 关联：M0-03、REL-01、手册 11

## 背景

下载的 `zznote-0.0.7-mac-arm64.dmg` 通过 `hdiutil verify`，但包内应用的 `codesign --verify --deep --strict` 失败，报 `code has no resources but signature indicates they must be present`。应用仍带 Electron linker 签名，Info.plist 未绑定、没有 sealed resources。旧配置将 `identity: null` 误解成 ad-hoc，而该值实际跳过签名。

## 决定

- 无证书时显式 `identity: "-"` 并强制签名成功；为内部包使用专用 entitlements，加入 ad-hoc 所需的 library-validation 例外，保留 hardened runtime。
- 有证书时由 CJS 配置移除固定 identity，启用证书查找，使用不含上述例外的正式 entitlements；修正相对于 desktop 工作目录的文件路径。
- 将证书和公证凭据传给真正的 builder 步骤；凭据齐全时使用 builder 内置公证，在 DMG/ZIP 归档之前完成 notarization/staple。
- CI 对全部 macOS 构建校验签名，包括 ad-hoc，防止跳过签名仍上传。

## 证据与边界

`tests/mac-signing.test.mjs` 覆盖无证书、证书与完整公证凭据三种配置。本机用真实 electron-builder 生成新的 arm64 应用，`codesign` 校验通过，Info.plist 与资源已封装，并用隔离笔记库启动到应用窗口。

本机没有 Developer ID 证书，无法实测正式签名/公证；ad-hoc 不等于 Gatekeeper 对外分发信任。本次没有清除 quarantine、关闭 Gatekeeper 或修改已下载 DMG。

[electron-builder v26 签名说明](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/) 明确区分 null、ad-hoc 与 Developer ID；该决定替代 ADR 0051 中 null 等同 ad-hoc、归档后单独公证的约定。
