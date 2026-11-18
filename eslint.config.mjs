import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import vue from 'eslint-plugin-vue';
import globals from 'globals';

export default tseslint.config(
  {
    /*
      `release/` 是 electron-builder 的输出目录（含整个 .app 与 asar 解包内容）。
      它已在 `.gitignore` 里，但 ESLint 用的是自己的 ignores：漏掉它的话，
      打过一次包之后 `pnpm check` 会去扫描 `知周AI笔记.app/Contents/Resources/mcp/*.cjs`，
      报几百个「未使用变量」——那些是 esbuild 产出的打包代码，不该被 lint。
    */
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/coverage/**',
      '**/release/**',
      'pnpm-lock.yaml',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // TypeScript 自己负责未声明标识符检查，ESLint 的 no-undef 会误报类型位置。
    files: ['**/*.ts', '**/*.vue'],
    rules: { 'no-undef': 'off' },
  },
  ...vue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: 'module' },
    },
  },
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // electron-builder 配置/钩子与 Electron E2E harness 必须是可 require 的 CJS 模块。
    files: ['scripts/**/*.cjs', 'apps/desktop/*.cjs', 'apps/desktop/tests/e2e/**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
