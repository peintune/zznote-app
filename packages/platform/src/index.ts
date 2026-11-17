/**
 * @zznote/platform — 账号、遥测、授权与额度（PLT-02）。
 *
 * - `entitlements.ts`：套餐与功能判定（**功能开关的唯一真相**）
 * - `device-pro.ts`：本机 Pro 授权的离线验签
 * - `machine-identity.ts`：设备指纹（原始机器 ID 不上传）
 * - `telemetry-events.ts`：事件白名单（**只记计数与类别，不记正文**）
 * - `telemetry.ts`：上报队列（默认关闭、100 条上限、指数退避、关闭即清空）
 * - `payment-url.ts`：收银台地址白名单校验
 * - `client.ts`：平台接口调用
 *
 * 主进程持有全部平台逻辑；renderer 只通过 IPC 拿状态、触发动作。
 */

export { PLANS, can, canDeepSearch, historyLimit } from './entitlements';
export type { Decision, EntitlementState, Feature, Plan, Quota, Tier } from './entitlements';

export {
  LicenseCheckError,
  PROBLEM_MESSAGES,
  checkLicense,
  demoPayload,
  signLicense,
} from './device-pro';
export type {
  License,
  LicenseCheck,
  LicenseContext,
  LicensePayload,
  LicenseProblem,
} from './device-pro';

export {
  FINGERPRINT_PREFIX,
  MachineIdentity,
  MachineIdentityError,
  fingerprint,
  readRawIdentity,
} from './machine-identity';
export type { RawIdentityReader } from './machine-identity';

export {
  MAX_BATCH,
  MAX_QUEUE,
  sanitizeEvent,
  sanitizeStack,
  sizeBucket,
  validateEvent,
} from './telemetry-events';
export type {
  SizeBucket,
  TelemetryBatch,
  TelemetryEvent,
  TelemetryEventName,
  TelemetryEvents,
} from './telemetry-events';

export { Telemetry, createFileStore } from './telemetry';
export type { TelemetryOptions, TelemetrySender, TelemetryStore } from './telemetry';

export { PaymentUrlError, isPaymentUrl, paymentUrl } from './payment-url';
export {
  CHECK_INTERVAL_MS,
  compareVersions,
  currentPlatform,
  evaluateUpdate,
  isSafeDownloadUrl,
  parseVersion,
} from './update';
export type { UpdateCheck, UpdateInfo, UpdatePlatform, UpdateTarget } from './update';
export {
  EMPTY_LEGAL,
  LEGAL_TITLES,
  hasAnyLegalLink,
  isUsableLegalUrl,
  sanitizeLegalLinks,
} from './legal';
export type { LegalLinks, LegalPage } from './legal';
export { formatDiagnostics, newRequestId, validateFeedback } from './feedback';
export type { DiagnosticInfo, FeedbackResult, FeedbackType } from './feedback';
export type { SafeStorageLike } from './safe-storage';

export { PlatformClient, PlatformError } from './client';
export type { Balance, Fetcher, PlatformConfig, Session } from './client';

/** 包名常量（`tests/workspace.test.ts` 用它验证 workspace 链接）。 */
export const PACKAGE_NAME = '@zznote/platform' as const;
