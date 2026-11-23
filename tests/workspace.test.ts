import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { PACKAGE_NAME as ai } from '@zznote/ai';
import { PACKAGE_NAME as core } from '@zznote/core';
import { PACKAGE_NAME as editor } from '@zznote/editor';
import { PACKAGE_NAME as exporters } from '@zznote/exporters';
import { PACKAGE_NAME as importers } from '@zznote/importers';
import { PACKAGE_NAME as index } from '@zznote/index';
import { PACKAGE_NAME as mcp } from '@zznote/mcp';
import { PACKAGE_NAME as platform } from '@zznote/platform';
import { PACKAGE_NAME as preview } from '@zznote/preview';
import { PACKAGE_NAME as retrieval } from '@zznote/retrieval';
import { PACKAGE_NAME as shared } from '@zznote/shared';

interface WorkspacePackage {
  name: string;
  private?: boolean;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_NAMES = [
  'shared',
  'core',
  'index',
  'retrieval',
  'mcp',
  'importers',
  'exporters',
  'editor',
  'preview',
  'ai',
  'platform',
];

/**
 * 允许的外部依赖白名单。新增依赖必须先确认许可证允许商用、近一年有维护，
 * 并在 ADR 里写明理由（AGENTS.md 硬性规则 16），再同步更新这里。
 *
 * ED-01 新增（ADR 0013，全部 MIT）：
 * - remark 管线：unified / remark-parse / remark-gfm / remark-stringify / remark-frontmatter
 * - mdast 工具：mdast-util-to-string / unist-util-visit
 * - 编辑器：@tiptap/core / @tiptap/pm / @tiptap/starter-kit（3.34.0，不含任何 @tiptap-pro）
 */
const APPROVED_EXTERNAL_DEPS = [
  'zod',
  'chokidar',
  'yaml',
  'unified',
  'remark-parse',
  'remark-gfm',
  'remark-stringify',
  'remark-frontmatter',
  'mdast-util-to-string',
  'unist-util-visit',
  '@tiptap/core',
  '@tiptap/pm',
  '@tiptap/starter-kit',
  // ED-04（ADR 0018）：全部 Tiptap 3.34.0 官方 MIT 包 + KaTeX
  '@tiptap/extension-details',
  '@tiptap/extension-mathematics',
  '@tiptap/extension-table-of-contents',
  '@tiptap/extension-file-handler',
  '@tiptap/extension-drag-handle',
  '@tiptap/extension-emoji',
  '@tiptap/extension-image',
  'katex',
  // 纯类型包，无运行时产物
  // PV-02（ADR 0022）：HTML 清洗，MPL-2.0 或 Apache-2.0 双许可
  'dompurify',
  // EXP-01（ADR 0024）：Markdown 解析与打包
  'remark-frontmatter',
  'remark-gfm',
  'remark-parse',
  'unified',
  '@types/mdast',
  // MCP-01（ADR 0032）：MCP 协议实现，MIT。官方 SDK，自己实现 stdio + JSON-RPC
  // 只会把「协议演进」这件事收到自己身上，没有收益。
  '@modelcontextprotocol/sdk',
  // UI-04（ADR 0055）：代码块与代码文件的语法高亮。
  // lowlight 是 highlight.js 的 AST 封装（MIT），只取 common 语言集；
  // extension-code-block-lowlight 与其余 Tiptap 包同为 3.34.0。
  'lowlight',
  '@tiptap/extension-code-block-lowlight',
  // ED-07（ADR 0064）：表格、任务列表（Tiptap 3.34.0，MIT）与公式的 Markdown 解析（MIT）。
  '@tiptap/extension-table',
  '@tiptap/extension-list',
  'remark-math',
  'mdast-util-math',
  // AI-13（ADR 0068）：PDF 正文抽取。MIT，pdfjs-dist 的无依赖 serverless 打包。
  'unpdf',
  // ADR 0090：本地生成可编辑的 PowerPoint 文件，MIT。
  'pptxgenjs',
];

const readJson = (relative: string): WorkspacePackage =>
  JSON.parse(readFileSync(path.join(root, relative), 'utf8')) as WorkspacePackage;

describe('M0-01 单仓库骨架', () => {
  it('11 个包都能通过 workspace 解析并导出包名', () => {
    expect([
      shared,
      core,
      index,
      retrieval,
      mcp,
      importers,
      exporters,
      editor,
      preview,
      ai,
      platform,
    ]).toEqual(PACKAGE_NAMES.map((name) => `@zznote/${name}`));
  });

  it.each([...PACKAGE_NAMES])('%s 的包依赖已登记且不含私有源', (name) => {
    const pkg = readJson(`packages/${name}/package.json`);
    expect(pkg.name).toBe(`@zznote/${name}`);
    expect(pkg.private).toBe(true);
    expect(pkg.scripts?.test).toBeDefined();
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [dep, version] of Object.entries(deps)) {
      if (dep.startsWith('@zznote/')) {
        expect(version).toBe('workspace:*');
      } else {
        expect(APPROVED_EXTERNAL_DEPS).toContain(dep);
        expect(version).toMatch(/^[\^~]?\d+\.\d+\.\d+/);
      }
    }
  });

  it('根命令 check / test / dev 都已登记', () => {
    const pkg = readJson('package.json');
    for (const script of ['check', 'test', 'dev']) {
      expect(pkg.scripts?.[script]).toBeDefined();
    }
  });
});
