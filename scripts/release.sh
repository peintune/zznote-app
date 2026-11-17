#!/usr/bin/env bash
# ported from pasteguana/release.sh @8252ba8
# 改动：改用 pnpm、同步根与 apps/desktop 两个版本号、发布前跑 prepare-release.cjs；
# 本仓库的签名公证由 REL-01 接入，当前流程只产出未签名安装包。
# 一键发版：校验 → 升版本号 → 提交 → 打标签 → 原子推送分支和标签。
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  cat <<'HELP'
用法：
  ./scripts/release.sh "修复快捷键延迟"             自动 patch +1
  ./scripts/release.sh "新增功能" 1.1.0             指定版本号（可带 v）
  ./scripts/release.sh --dry-run "预览发布" [版本号]  只预览，不修改或推送

正式运行要求工作区干净，会更新根 package.json / apps/desktop/package.json /
pnpm-lock.yaml，并向 origin 原子推送当前分支和新标签。
自动版本取 package.json 与最新正式 v 标签中的较大值，再 patch +1。
HELP
}

DRY_RUN=false
if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then usage; exit 0; fi
if [ "${1:-}" = "--dry-run" ]; then DRY_RUN=true; shift; fi
if [ "$#" -gt 2 ]; then usage >&2; exit 1; fi
MSG="${1:-}"
VER="${2:-}"
if [ -z "$MSG" ]; then
  if [ -t 0 ]; then read -r -p "提交信息: " MSG; else usage >&2; exit 1; fi
fi
if [[ ! "$MSG" =~ [^[:space:]] ]]; then echo "提交信息不能为空。" >&2; exit 1; fi

for tool in git node pnpm; do
  command -v "$tool" >/dev/null || { echo "请先安装 $tool。" >&2; exit 1; }
done
git rev-parse --is-inside-work-tree >/dev/null
BRANCH=$(git symbolic-ref --quiet --short HEAD) || { echo "当前为 detached HEAD，请先切换到要发布的分支。" >&2; exit 1; }
if [ -n "$(git ls-files --unmerged)" ]; then echo "请先解决合并冲突。" >&2; exit 1; fi

# 只检查将进入提交的文件名，不读取或输出私钥内容。
node <<'NODE'
const { execFileSync } = require("node:child_process");
const names = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
if (names.some((name) => /(^|\/)\.env(?:\.|$)/.test(name) && !/(^|\/)\.env\.example$/.test(name) || /(^|\/)[^/]*private[^/]*\.pem$|\.(?:key|p12|pfx)$/i.test(name))) {
  console.error("待提交文件包含私有环境配置或私钥，请先取消跟踪并加入 .gitignore。");
  process.exit(1);
}
NODE

if [ "$DRY_RUN" = false ]; then
  git fetch --tags origin
  git remote get-url origin >/dev/null
  if [ -n "$(git status --porcelain)" ]; then echo "工作区不干净，请先提交或暂存所有变更。" >&2; exit 1; fi
else
  echo "预览模式：不同步远程标签、不检查远端、不修改文件、不提交或推送。"
fi

VER=$(node scripts/release-version.mjs --next "$VER")
TAG="v$VER"
if git show-ref --verify --quiet "refs/tags/$TAG"; then echo "标签 $TAG 已存在，请使用更大的版本号。" >&2; exit 1; fi

node scripts/prepare-release.cjs
printf '分支：%s\n版本：%s\n提交：%s\n' "$BRANCH" "$TAG" "$MSG"
if [ "$DRY_RUN" = true ]; then echo "预览完成：未修改文件、提交、创建标签或推送。"; exit 0; fi

node scripts/release-version.mjs --apply "$VER"
pnpm install --lockfile-only
GITHUB_REF_TYPE=tag GITHUB_REF_NAME="$TAG" node scripts/prepare-release.cjs
git add package.json apps/desktop/package.json pnpm-lock.yaml
git update-index --chmod=+x scripts/release.sh
if git diff --cached --quiet; then
  echo "版本号未变化，使用当前提交创建标签。"
else
  git commit -m "$MSG"
fi
git tag -a "$TAG" -m "zznote $TAG"
if ! git push --atomic origin "HEAD:refs/heads/$BRANCH" "refs/tags/$TAG"; then
  echo "推送失败；本地提交和标签已保留。处理远程分支或权限问题后，可重试：" >&2
  printf 'git push --atomic origin %q %q\n' "HEAD:refs/heads/$BRANCH" "refs/tags/$TAG" >&2
  exit 1
fi
printf '\n✓ %s 已推送，GitHub Actions 将构建安装包并创建 Release 草稿。\n' "$TAG"
