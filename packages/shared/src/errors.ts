/**
 * 错误码登记表。新增错误码必须先登记再使用（AGENTS.md 完成标准第 4 条）。
 * 界面按 code 显示中文提示，message 只用于日志和调试，不展示原始技术细节。
 */
export const ZZ_ERROR_CODES = {
  /** 钱包读取或充值失败；message 为面向用户的支付提示。 */
  ZZ_BILLING_FAILED: 'ZZ_BILLING_FAILED',
  ZZ_INVALID_INPUT: 'ZZ_INVALID_INPUT',
  ZZ_CHANNEL_NOT_FOUND: 'ZZ_CHANNEL_NOT_FOUND',
  ZZ_PATH_OUTSIDE_VAULT: 'ZZ_PATH_OUTSIDE_VAULT',
  ZZ_FORBIDDEN_URL: 'ZZ_FORBIDDEN_URL',
  ZZ_INTERNAL_ERROR: 'ZZ_INTERNAL_ERROR',
  ZZ_CONVERSATION_BUSY: 'ZZ_CONVERSATION_BUSY',
  ZZ_AI_CANCELLED: 'ZZ_AI_CANCELLED',
  ZZ_AI_CREDITS_REQUIRED: 'ZZ_AI_CREDITS_REQUIRED',
  ZZ_AI_SIGNIN_REQUIRED: 'ZZ_AI_SIGNIN_REQUIRED',
  ZZ_AI_OUTPUT_LIMIT: 'ZZ_AI_OUTPUT_LIMIT',
  ZZ_AI_TASK_LIMIT: 'ZZ_AI_TASK_LIMIT',
  ZZ_AI_TOOL_RESPONSE_INVALID: 'ZZ_AI_TOOL_RESPONSE_INVALID',
  ZZ_AI_SERVICE_FAILED: 'ZZ_AI_SERVICE_FAILED',
  ZZ_AI_HOSTED_INTERRUPTED: 'ZZ_AI_HOSTED_INTERRUPTED',
  ZZ_AI_HOSTED_UNAVAILABLE: 'ZZ_AI_HOSTED_UNAVAILABLE',
  ZZ_ACCOUNT_SIGNIN_REQUIRED: 'ZZ_ACCOUNT_SIGNIN_REQUIRED',
  // CORE-01：笔记库与文件操作
  ZZ_VAULT_NOT_FOUND: 'ZZ_VAULT_NOT_FOUND',
  ZZ_FILE_NOT_FOUND: 'ZZ_FILE_NOT_FOUND',
  ZZ_ALREADY_EXISTS: 'ZZ_ALREADY_EXISTS',
  ZZ_EXTERNAL_CONFLICT: 'ZZ_EXTERNAL_CONFLICT',
  ZZ_TRASH_UNAVAILABLE: 'ZZ_TRASH_UNAVAILABLE',
  // IDX-01：索引库与索引 worker
  ZZ_INDEX_UNAVAILABLE: 'ZZ_INDEX_UNAVAILABLE',
  ZZ_INDEX_FAILED: 'ZZ_INDEX_FAILED',
} as const;

export type ZzErrorCode = keyof typeof ZZ_ERROR_CODES;

export interface ZzErrorPayload {
  code: ZzErrorCode;
  message: string;
}

export class ZzError extends Error {
  readonly code: ZzErrorCode;

  constructor(code: ZzErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ZzError';
    this.code = code;
  }

  toPayload(): ZzErrorPayload {
    return { code: this.code, message: this.message };
  }
}
