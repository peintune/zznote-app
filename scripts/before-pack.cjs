'use strict';
// ported from pasteguana/scripts/before-pack.cjs @8252ba8
// 改动：输入清单改由 package-security.cjs 按 zznote 目录结构决定。
const path = require('node:path');

module.exports = () => {
  const { checkInputs } = require('./package-security.cjs');
  const root = path.resolve(__dirname, '..');
  const result = checkInputs(root);
  console.log(`[package-security] 输入检查通过：${result.checkedFiles} 个文件未包含密钥。`);
};
