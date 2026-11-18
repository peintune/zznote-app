/**
 * 依赖方向守卫。方向图见 docs/handbook/01-architecture.md 与 AGENTS.md 第 4 节。
 * 键是包名，值是它允许依赖的工作区包（不含自身）。
 */
const BOUNDARIES = {
  shared: [],
  core: ['shared'],
  index: ['core', 'shared'],
  retrieval: ['index', 'core', 'shared'],
  mcp: ['retrieval', 'index', 'core', 'shared'],
  importers: ['core', 'shared'],
  editor: ['shared'],
  preview: ['core', 'shared'],
  exporters: ['core', 'shared'],
  ai: ['shared'],
  platform: ['shared'],
};

const boundaryRules = Object.entries(BOUNDARIES).map(([name, allowed]) => {
  const allowedPaths = [name, ...allowed].join('|');
  const readable = allowed.length > 0 ? allowed.map((dep) => `@zznote/${dep}`).join('、') : '无';
  return {
    name: `zz-package-boundary-${name}`,
    severity: 'error',
    comment: `@zznote/${name} 只允许依赖：自身、${readable}（01-architecture.md）`,
    from: { path: `^packages/${name}/` },
    to: {
      path: '^packages/',
      pathNot: `^packages/(?:${allowedPaths})/`,
    },
  };
});

export default {
  forbidden: [
    ...boundaryRules,
    {
      name: 'no-circular',
      severity: 'error',
      comment: '禁止包之间的循环依赖',
      from: {},
      to: { circular: true },
    },
    {
      name: 'zz-no-electron-in-pure-node-packages',
      severity: 'error',
      comment: 'core/index/retrieval/importers 必须保持纯 Node，供 MCP 进程和评测脚本复用',
      from: { path: '^packages/(?:core|index|retrieval|importers)/' },
      to: { path: '^electron(?:$|/)' },
    },
    {
      name: 'zz-renderer-package-whitelist',
      severity: 'error',
      comment: 'renderer 只能依赖 shared、editor、preview',
      from: { path: '^apps/desktop/src/renderer/' },
      to: {
        path: '^packages/',
        pathNot: '^packages/(?:shared|editor|preview)/',
      },
    },
    {
      name: 'zz-renderer-no-node',
      severity: 'error',
      comment: 'renderer 在 sandbox 模式下运行，不能拿到 Node 或 Electron',
      from: { path: '^apps/desktop/src/renderer/' },
      to: { path: '^(?:electron|node:)' },
    },
  ],
  options: {
    // 只分析源码依赖；打包后的大型 CJS 和安装包不应再次解析。
    exclude: { path: '^(?:apps|packages)/[^/]+/(?:dist|release)(?:/|$)' },
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      extensions: ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.vue'],
      conditionNames: ['import', 'types', 'node', 'default'],
      exportsFields: ['exports'],
      mainFields: ['module', 'main', 'types'],
    },
  },
};
