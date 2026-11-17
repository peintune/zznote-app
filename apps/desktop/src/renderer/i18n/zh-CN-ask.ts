/**
 * 问笔记的进度与耗时文案（AI-11）。
 *
 * 从 `zh-CN.ts` 拆出来：主文件已顶到 400 行上限（ED-07 拆 `zh-CN-editor.ts` 是同一个原因）。
 * 这里的 key 与主表合并成同一个 `zhCN`，调用方仍然只用 `t('key')`。
 */

export const askProgressMessages = {
  askStop: '停止',
  askScopeVault: '整个笔记库',
  askScopeFolder: '当前文件夹「{name}」',
  askScopeFile: '只问这一篇「{name}」',
  askScopeCode: '也搜代码和网页',
  askScopeCodeHint: '默认只在笔记、文档、PDF 里找。勾选后代码文件和网页也参与检索。',
  askScopedEmpty: '这个范围里没有找到相关内容。可以换成「整个笔记库」再试。',
  askStageGenerate: '正在生成回答…',
  askStageJudge: '正在请模型判断哪些段落有用…',
  askStageRetrieve: '正在检索…',
  askTimingRetrieve: '本地检索 {s} 秒',
  askTimingJudge: '判定 {n} 次 {s} 秒',
  askTimingGenerate: '生成 {s} 秒',
  askTimingFirst: '首字 {s} 秒',
} as const;
