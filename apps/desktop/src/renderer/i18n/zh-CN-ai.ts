/**
 * AI 服务设置里「判定服务（JEV）」相关文案（AI-14）。
 *
 * 从 `zh-CN.ts` 拆出来：主文件已顶到 400 行上限（与 `zh-CN-ask.ts`、`zh-CN-editor.ts`
 * 同一个原因）。key 与主表合并成同一个 `zhCN`，调用方仍然只用 `t('key')`。
 */

export const aiJudgeMessages = {
  aiAddJudge: '添加判定服务（JEV）',
  aiKindLabel: '服务类型',
  aiKind_chat: '对话模型',
  aiKind_systemone: '判定模型（JEV）',
  aiKindFixed: '服务类型创建后不能修改，需要换类型请删除后重新添加。',
  aiKindJudgeHint:
    '判定模型只给检索到的段落打相关性分数，不会写回答。它只能用于「证据判定」，回答仍由对话模型生成。',
  aiEndpointJudgeHint:
    '填基础地址（如 https://host/v1），会自动补 /systemone。这里没有默认地址，请填你自己的判定服务地址。只允许 https，本机地址可用 http。',
  aiJudgeLabelDefault: 'JEV 判定',
  aiJudgeModelDefault: 'jev-1.14',
  aiTest: '测试连接',
  aiTesting: '测试中',
  aiTestPrivacy: '测试只发送两条内置的示例文字，不会发送你的笔记。',
  aiTestFailed: '连接测试失败',
  aiBadgeJudge: '判定',
  aiPurposeJudgeOnly: '判定模型只能用于「证据判定」。',
} as const;
