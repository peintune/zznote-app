/**
 * M0-03 验收 1 的结构守护：PR 必须触发 check/test，第三方 Action 必须固定 SHA，
 * tag 构建矩阵覆盖 macOS/Windows 三个目标，Release 只能是草稿。
 * 语法另由 CI/本地的 actionlint 校验。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflow = readFileSync(path.join(root, '.github/workflows/build.yml'), 'utf8');
const builder = JSON.parse(
  readFileSync(path.join(root, 'apps/desktop/electron-builder.json'), 'utf8'),
);
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

describe('CI workflow', () => {
  it('PR 与 tag 都会触发工作流', () => {
    expect(workflow).toMatch(/pull_request:/);
    expect(workflow).toMatch(/tags:\s*\[['"]v\*['"]\]/);
    expect(workflow).toMatch(/workflow_dispatch:/);
  });

  it('PR 的 check/test 命令与 pnpm 冻结安装齐全', () => {
    expect(workflow).toMatch(/pnpm install --frozen-lockfile/);
    expect(workflow).toContain('run: pnpm check');
    expect(workflow).toContain('run: pnpm test');
    expect(workflow).toContain('run: pnpm test:e2e');
    expect(workflow).toContain('node scripts/prepare-release.cjs');
  });

  it('gitleaks 固定到已验证版本，并加入 PATH 供 check 调用', () => {
    expect(workflow).toMatch(/GITLEAKS_VERSION:\s*['"]8\.30\.1['"]/);
    expect(workflow).toContain('gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz');
    expect(workflow).toContain('gitleaks version');
  });

  it('所有第三方 Action 都固定到 40 位 commit SHA', () => {
    const uses = [...workflow.matchAll(/^\s*- uses:\s*(\S+)/gm)].map((match) => match[1]);
    expect(uses.length).toBeGreaterThanOrEqual(8);
    for (const name of uses) expect(name).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  it('macOS/Windows 三个目标的构建矩阵与打包命令齐全', () => {
    for (const name of ['Windows x64', 'macOS Apple Silicon', 'macOS Intel']) {
      expect(workflow).toContain(`name: ${name}`);
    }
    expect(workflow).toContain('pnpm dist:mac -- --${{ matrix.arch }} --publish never');
    expect(workflow).toContain('pnpm dist:win -- --${{ matrix.arch }} --publish never');
  });

  it('签名凭据来自 Secrets，无证书时降级为 ad-hoc（REL-01）', () => {
    // 证书与公证凭据必须从 Secrets 注入，绝不能写进 workflow 或仓库配置。
    for (const secret of ['MAC_CSC_LINK', 'MAC_CSC_KEY_PASSWORD', 'APPLE_ID', 'WIN_CSC_LINK']) {
      expect(workflow).toContain(`secrets.${secret}`);
    }
    // 没有证书时 `CSC_IDENTITY_AUTO_DISCOVERY=false` 走 ad-hoc，不让构建失败。
    expect(workflow).toContain('CSC_IDENTITY_AUTO_DISCOVERY=false');
    // 有证书时开启自动发现。
    expect(workflow).toContain('CSC_IDENTITY_AUTO_DISCOVERY=true');
    // 签名后要验证（避免「以为签了其实没签」）。
    expect(workflow).toContain('codesign --verify');
    // 凭据传给真正执行 builder 的步骤，公证在生成 dmg/zip 前完成。
    expect(workflow).toContain('secrets.APPLE_APP_SPECIFIC_PASSWORD');
  });

  it('安装包直接上传草稿，再汇总校验和', () => {
    expect(workflow).toContain('node scripts/release-assets.mjs prepare');
    expect(workflow).toContain('node scripts/release-assets.mjs upload');
    expect(workflow).toContain('node scripts/release-assets.mjs finalize');
    expect(workflow).not.toMatch(/uses: actions\/(upload|download)-artifact@/);
  });
});

describe('electron-builder 配置', () => {
  it('沿用 appId 与中文产品名，目标覆盖 macOS/Windows 的产物', () => {
    expect(builder.appId).toBe('com.taigoodai.znote');
    expect(builder.productName).toBe('知周AI笔记');
    expect(builder.mac.target).toEqual(['dmg', 'zip']);
    expect(builder.win.target).toEqual(['nsis']);
    expect(builder.mac.identity).toBe('-');
  });

  it('使用 files 白名单，且挂上打包安全钩子', () => {
    expect(builder.asar).toBe(true);
    expect(builder.files).toContain('dist/**/*');
    expect(builder.files).toContain('!**/*.map');
    expect(builder.files).toContain('!**/.env*');
    expect(builder.files).toContain('!node_modules/@zznote/**');
    expect(builder.beforePack).toContain('before-pack.cjs');
    expect(builder.afterPack).toContain('after-pack.cjs');
  });

  it('根命令登记了构建与 macOS/Windows 打包入口', () => {
    for (const script of ['build', 'dist:mac', 'dist:win']) {
      expect(pkg.scripts[script]).toBeDefined();
    }
    expect(pkg.scripts['dist:mac']).toContain('electron-builder');
  });
});
