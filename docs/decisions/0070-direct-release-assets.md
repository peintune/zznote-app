# 0070 安装包直接上传 GitHub Release 草稿

- 状态：已接受
- 日期：2026-11-18
- 关联：M0-03、REL-01、手册 11

## 背景

构建已成功，但 `actions/upload-artifact` 因账户存储配额耗尽而失败。用户选择让安装包直接进入 Release 草稿，绕过 Actions artifact 存储。

## 决定

新增独立准备任务，串行创建或复用草稿；三个构建目标直接上传自身的安装包；全部成功后从草稿下载五个安装包，流式计算 SHA256 并上传清单。移除 upload-artifact/download-artifact。

沿用预装 gh CLI 与仅相关任务可写的 GITHUB_TOKEN，不增加第三方 Action 或依赖。每次修改前检查草稿状态，拒绝已发布版本；API 错误不能被误判为不存在。准备草稿和每次上传安装包都先撤下旧校验和，兼容单独重跑构建任务和并行任务重复删除。版本构建沿用版本 tag，手动分支构建使用 `build-<run_id>` 并固定到当前 SHA。

## 备选方案

清理历史 artifacts 或缩短保留时间仍依赖账户配额，而且安装包会先在 artifacts、再在 Release 重复保存，因此不采用。

## 证据与影响

- `tests/release-assets.test.mjs` 验证草稿创建/复用、预览提交、已发布版本拒绝、API 错误、同名替换、缺失安装包与实际 SHA256 计算。
- `tests/release-assets-cli.test.mjs` 使用真实 gh CLI 与本机分页 API 验证筛选输出，超过 1 MiB 的历史记录不会进入 Node 输出缓冲；本机未安装 gh 时跳过此项，GitHub runner 预装 gh。
- [GitHub Release 存储说明](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases#storage-and-bandwidth-quotas)：单文件须小于 2 GiB，Release 总大小无上限。
- [gh release upload](https://cli.github.com/manual/gh_release_upload)：使用 `--clobber` 替换同名草稿资产；正式版本在调用前被守卫拒绝。
- 只更改草稿存储流程，不清理历史 artifacts、不自动发布。新流程需提交后在 GitHub Actions 首次实跑验证账户权限与真实上传。
