/**
 * 编辑器元素相关文案（ED-07）：公式编辑面板等。
 *
 * 从 `zh-CN.ts` 拆出来，是因为主文件已贴近 400 行上限。
 * 这里的 key 与主表合并成同一个 `zhCN`，调用方仍然只用 `t('key')`。
 */

export const editorElementMessages = {
  mathPlaceholder: '输入 LaTeX，例如 \\frac{a}{b}',
  mathInputLabel: 'LaTeX 公式',
  mathEmpty: '预览',
  mathError: '公式有语法错误',
  mathConfirm: '确定',
  mathRemove: '删除公式',

  // 表格工具条（ED-07）
  tableToolbarLabel: '表格工具',
  tableAddRowBefore: '在上方插入行',
  tableAddRowAfter: '在下方插入行',
  tableAddColBefore: '在左侧插入列',
  tableAddColAfter: '在右侧插入列',
  tableDeleteRow: '删除当前行',
  tableDeleteCol: '删除当前列',
  tableToggleHeader: '切换表头行',
  tableDelete: '删除表格',
} as const;
