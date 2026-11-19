/**
 * 账号与购买的 IPC 处理器（PLT-03）。
 *
 * 只做转发；状态机在 `account-service.ts`。
 * **不返回**机器指纹与会话 token（见 `account-contracts.ts` 的说明）。
 */

import { ZzError, type IpcInput } from '@zznote/shared';

import { cancelHostedAi } from './ai-service';
import { accountService } from './account-state';
import { handleIpc } from './ipc';
import { track } from './telemetry-state';

/** 账号处理器。 */
export const accountHandlers = {
  'account.credits': (raw: unknown) =>
    handleIpc('account.credits', raw, () => billing(() => requireService().credits())),
  'account.checkIn': (raw: unknown) =>
    handleIpc('account.checkIn', raw, () => billing(() => requireService().credits(true))),
  'account.catalog': (raw: unknown) =>
    handleIpc('account.catalog', raw, () => billing(() => requireService().catalog())),
  'account.wallet': (raw: unknown) =>
    handleIpc('account.wallet', raw, () => billing(() => requireService().wallet())),
  'account.ledger': (raw: unknown) =>
    handleIpc('account.ledger', raw, () => billing(() => requireService().ledger())),
  'account.status': (raw: unknown) =>
    handleIpc('account.status', raw, () => {
      const service = accountService();
      if (!service) {
        return {
          pro: false,
          available: false,
          error: '',
          signedIn: false,
          email: '',
          problem: null,
        };
      }
      return service.current();
    }),

  'account.requestCode': (raw: unknown) =>
    handleIpc('account.requestCode', raw, async (input: IpcInput<'account.requestCode'>) => {
      const service = requireService();
      await service.requestCode(input.email);
      return { sent: true };
    }),

  'account.login': (raw: unknown) =>
    handleIpc('account.login', raw, async (input: IpcInput<'account.login'>) => {
      const service = requireService();
      const status = await service.login(input.email, input.code);
      cancelHostedAi();
      return status;
    }),

  'account.logout': (raw: unknown) =>
    handleIpc('account.logout', raw, async () => {
      cancelHostedAi();
      return requireService().logout();
    }),

  'account.refresh': (raw: unknown) =>
    handleIpc('account.refresh', raw, async () => requireService().refresh()),

  'account.redeemLegacy': (raw: unknown) =>
    handleIpc('account.redeemLegacy', raw, async (input: IpcInput<'account.redeemLegacy'>) => {
      const service = requireService();
      const result = await service.redeemLegacy(input.code);
      // PLT-05：兑换结果记个数（不记码本身）。
      track('legacy_redeemed', { reused: String(result.reused) });
      return result;
    }),

  'account.balance': (raw: unknown) =>
    handleIpc('account.balance', raw, async () => requireService().balance()),

  'account.createOrder': (raw: unknown) =>
    handleIpc('account.createOrder', raw, async (input: IpcInput<'account.createOrder'>) => {
      const service = requireService();
      const order = await billing(() => service.createOrder(input.sku));
      // PLT-05：只记 SKU，不记订单号（订单号可用于关联支付账户）。
      track('purchase_started', { sku: input.sku });
      return order;
    }),
};

/** 未初始化时给明确错误（而不是让界面无限等待）。 */
function requireService() {
  const service = accountService();
  if (!service) throw new Error('账号服务尚未就绪');
  return service;
}

/** 支付错误有明确的处理提示，避免通用内部错误吞掉「需登录/地址无效」。 */
async function billing<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new ZzError(
      'ZZ_BILLING_FAILED',
      error instanceof Error ? error.message : 'AI 钱包暂不可用，请稍后再试。',
    );
  }
}
