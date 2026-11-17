/**
 * XML 转义（EXP-02）。
 *
 * 单独一个文件的原因很实际：`docx.ts` 与 `docx-inline.ts` 都要用它，
 * 放在任何一个里都会让另一个反向依赖（本仓的循环依赖检查会拦）。
 */

/** 转义 XML 文本节点与属性值。 */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
