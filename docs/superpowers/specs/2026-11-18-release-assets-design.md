# 安装包直接上传 Release 草稿

用户选择：使用 GitHub Release 草稿保存安装包，绕过已耗尽的 Actions artifact 配额。

- 目标：macOS arm64/x64 的 dmg、zip 和 Windows x64 的 exe 直接进入同一草稿；保留人工正式发布。
- 方案比较：清理 Actions artifacts 可暂时释放配额，但继续重复存储安装包；直接上传草稿省去中转，采用此方案。
- 流程：检查/E2E → 单独准备草稿 → 三目标并行构建上传 → 从草稿下载五个安装包计算并上传 SHA256SUMS.txt。
- tag 构建沿用版本 tag；手动分支构建使用 `build-<run_id>` 预览草稿，并固定到本次 SHA。
- 失败边界：拒绝修改已发布版本；API 错误不能误判成草稿不存在；安装包缺失则不生成完整校验和。重复构建只替换草稿中的同名文件，并先撤下旧校验和。
- 非目标：清理历史 artifacts、调整账户付费设置、自动正式发布。
- 实现：沿用预装的 gh CLI 与 GITHUB_TOKEN，只给准备、上传与汇总任务 contents:write；不添加依赖。

