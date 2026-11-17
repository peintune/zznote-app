import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// pnpm 的严格 node_modules 布局下，根目录不会链接所有工作区包；
// 统一用别名把 @zznote/<name> 指到源码入口，和 tsconfig.base.json 的 paths 保持一致。
const packagesRoot = fileURLToPath(new URL('./packages/', import.meta.url)).replace(/\\/g, '/');

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@zznote\/([^/]+)$/,
        replacement: `${packagesRoot}$1/src/index.ts`,
      },
    ],
  },
  test: {
    environment: 'node',
    include: [
      'tests/**/*.test.{ts,mjs}',
      'packages/*/tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
    ],
    passWithNoTests: false,
    // 手册 02：core、index、editor 覆盖率 ≥ 80%。`pnpm test` 直接带阈值，CI 无需额外一步。
    coverage: {
      provider: 'v8',
      include: [
        'packages/core/src/**/*.ts',
        'packages/index/src/**/*.ts',
        'packages/editor/src/**/*.ts',
      ],
      // extensions.ts 只做 Tiptap 扩展装配，没有可断言的分支逻辑；
      // 它由 ED-02/ED-04 在真实编辑器里验证，这里排除以免拉低阈值。
      exclude: ['packages/editor/src/extensions.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
    },
  },
});
