/**
 * 错误码 → 用户可读文案（UI-07）。
 *
 * `errors.ts` 的注释写得很清楚：「界面按 code 显示中文提示，message 只用于日志
 * 和调试，不展示原始技术细节」。但实现没有做这一步——状态栏直接把
 * message 显示出来，于是用户看到的是 `file changed on disk`。
 *
 * 映射原则：
 * - 状态栏只有一行，文案要短（≤ 20 个汉字）；
 * - 说清「发生了什么 + 能做什么」，而不是复述技术原因；
 * - **没有映射的错误原样露出**——宁可显示原始消息，也不要吞掉一个未知故障，
 *   否则出问题时报不出线索。
 */

import { agentMessages } from '../i18n/zh-CN-ask';
import { creditsMessages } from '../i18n/zh-CN-credits';
import { conversationMessages } from '../i18n/zh-CN-conv';

/** 错误码 → 短文案。键取自 `ZZ_ERROR_CODES`。 */
const MESSAGES: Record<string, string> = {
  // 保存冲突：这是用户最可能遇到的，也是唯一需要他做决定的
  ZZ_EXTERNAL_CONFLICT: '文件已被其它程序修改，请重新打开确认',

  // 文件与路径
  ZZ_FILE_NOT_FOUND: '文件不存在，可能已被删除或改名',
  ZZ_ALREADY_EXISTS: '同名文件已存在',
  ZZ_PATH_OUTSIDE_VAULT: '路径超出笔记库范围',
  ZZ_TRASH_UNAVAILABLE: '系统回收站不可用',
  ZZ_VAULT_NOT_FOUND: '没有打开笔记库',

  // 索引
  ZZ_INDEX_UNAVAILABLE: '索引不可用',
  ZZ_INDEX_FAILED: '索引出错，可在设置里重建',

  ZZ_CONVERSATION_BUSY: conversationMessages.convBusy,
  ZZ_AI_CANCELLED: conversationMessages.convCancelled,

  ZZ_AI_CREDITS_REQUIRED: creditsMessages.creditsInsufficient,
  ZZ_AI_SIGNIN_REQUIRED: creditsMessages.creditsLoginRequired,
  ZZ_AI_OUTPUT_LIMIT: '模型回答被截断。可以继续任务或缩小问题范围。',
  ZZ_AI_TASK_LIMIT: '本轮调用次数已用完，可以继续任务。',
  ZZ_AI_TOOL_RESPONSE_INVALID: '模型返回的工具调用无法执行。可以继续任务。',
  ZZ_AI_SERVICE_FAILED: 'AI 服务未完成请求，可以重试或检查模型配置。',
  ZZ_AI_HOSTED_INTERRUPTED: agentMessages.agentHostedInterrupted,
  ZZ_AI_HOSTED_UNAVAILABLE: agentMessages.agentHostedUnavailable,
  ZZ_ACCOUNT_SIGNIN_REQUIRED: creditsMessages.historySignInHint,

  // 通用
  ZZ_INVALID_INPUT: '输入不合法',
  ZZ_CHANNEL_NOT_FOUND: '功能不可用（版本不匹配）',
  ZZ_FORBIDDEN_URL: '链接不被允许',
  ZZ_INTERNAL_ERROR: '内部错误',
};

/**
 * 把错误转成一行可展示的文案。
 *
 * @param code 错误码（`UiError.code`）；非 IPC 错误传 null
 * @param raw 原始消息，没有映射时原样返回
 */
export function friendlyError(code: string | null | undefined, raw: string): string {
  if (code && MESSAGES[code]) return MESSAGES[code];
  return raw;
}
