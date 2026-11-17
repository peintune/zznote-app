/**
 * 反馈提交服务（REL-04）。
 *
 * 只做三件事：校验、补齐环境字段、调平台。业务判断都在 `@zznote/platform`
 * 的 `feedback.ts` 与 `client.ts` 里（可单测）。
 *
 * ## 失败时保留草稿
 *
 * 提交失败（断网、服务端 503）时，草稿留在 renderer（它持有输入内容），
 * 用户点重试即可——`requestId` 不变，服务端若收到过就会去重。
 */

import { app } from 'electron';

import {
  PlatformClient,
  formatDiagnostics,
  validateFeedback,
  type DiagnosticInfo,
  type FeedbackType,
} from '@zznote/platform';

import { cachedInstallationId } from './installation-id';

/** 平台基地址（与账号服务一致）。 */
const PLATFORM_BASE = 'https://supabase-proxy.runjam.app/functions/v1/platform';

/** 提交输入。 */
export interface FeedbackInput {
  type: FeedbackType;
  content: string;
  requestId: string;
  email?: string;
  /** 用户勾选「附带版本与系统信息」。 */
  includeDiagnostics?: boolean;
}

/** 提交结果。 */
export interface FeedbackOutcome {
  ok: boolean;
  id: string;
  error: string;
}

/** 环境信息（不含任何用户内容）。 */
export function diagnostics(): DiagnosticInfo {
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    osVersion: process.getSystemVersion?.() ?? '',
  };
}

/** 提交一条反馈。 */
export async function submitFeedback(
  userDataDir: string,
  input: FeedbackInput,
): Promise<FeedbackOutcome> {
  const invalid = validateFeedback({
    type: input.type,
    content: input.content,
    ...(input.email !== undefined ? { email: input.email } : {}),
  });
  if (invalid !== '') return { ok: false, id: '', error: invalid };

  const content = input.includeDiagnostics
    ? `${input.content.trim()}\n${formatDiagnostics(diagnostics())}`
    : input.content.trim();

  try {
    const client = new PlatformClient({
      baseUrl: PLATFORM_BASE,
      product: 'zznote',
      appVersion: app.getVersion(),
    });
    const result = await client.sendFeedback({
      type: input.type,
      content,
      installationId: cachedInstallationId(userDataDir),
      requestId: input.requestId,
      ...(input.email !== undefined && input.email !== '' ? { email: input.email } : {}),
    });
    return { ok: true, id: result.id, error: '' };
  } catch (error) {
    return {
      ok: false,
      id: '',
      error: error instanceof Error ? error.message : '提交失败，请稍后重试。',
    };
  }
}
