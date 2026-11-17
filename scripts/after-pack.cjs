'use strict';
// ported from pasteguana/scripts/after-pack.cjs @8252ba8
// 改动：路径与产品名按 zznote 调整；检查逻辑见 package-security.cjs。
const path = require('node:path');

module.exports = (context) => {
  const { checkPackage } = require('./package-security.cjs');
  const root = path.resolve(__dirname, '..');
  const resources =
    context.electronPlatformName === 'darwin'
      ? path.join(
          context.appOutDir,
          context.packager.appInfo.productFilename + '.app',
          'Contents',
          'Resources',
        )
      : path.join(context.appOutDir, 'resources');
  const result = checkPackage(root, resources);
  console.log(
    `[package-security] 产物检查通过：${result.archiveEntries} 个 asar 条目，逐文件核验 ${result.inspectedEntries} 个。`,
  );
};
