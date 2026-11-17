import {
  IPC_CHANNELS,
  IpcContracts,
  ZZ_ERROR_CODES,
  ZzError,
  type IpcChannel,
  type IpcInput,
  type IpcOutput,
  type IpcResult,
  type ZzErrorCode,
  type ZzErrorPayload,
} from '@zznote/shared';
import { app, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';

export type IpcHandler = (
  raw: unknown,
  /** 需要知道「谁发的」时用（例如把进度推回给发起请求的窗口）。 */
  event?: IpcMainInvokeEvent,
) => Promise<IpcResult<unknown>> | IpcResult<unknown>;

/** 把业务层抛出的 ZzError 原样交给界面；未登记的错误码统一收敛为内部错误。 */
function toErrorPayload(cause: unknown): ZzErrorPayload {
  if (cause instanceof ZzError) return cause.toPayload();
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    const code = (cause as { code: unknown }).code;
    if (typeof code === 'string' && code in ZZ_ERROR_CODES) {
      const message =
        'message' in cause && typeof cause.message === 'string'
          ? cause.message
          : 'IPC handler failed';
      return { code: code as ZzErrorCode, message };
    }
  }
  // 普通 Error 保留原 message：一律收敛成「IPC handler failed」会让排查只能靠复现，
  // 而 message 里通常是「哪个文件读不到」这类关键信息，且不含堆栈、不泄漏路径之外的隐私。
  const detail = cause instanceof Error && cause.message ? cause.message : 'IPC handler failed';
  return new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, detail, cause).toPayload();
}

/** 统一的 IPC 网关：按登记契约校验入参和出参，错误转成 { code, message }。 */
export async function handleIpc<C extends IpcChannel>(
  channel: C,
  raw: unknown,
  run: (input: IpcInput<C>) => IpcOutput<C> | Promise<IpcOutput<C>>,
): Promise<IpcResult<IpcOutput<C>>> {
  const contract = IpcContracts[channel];
  const parsed = contract.input.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, 'IPC input is invalid').toPayload(),
    };
  }
  try {
    const output = contract.output.safeParse(await run(parsed.data as IpcInput<C>));
    if (!output.success) {
      // 出参不合法说明处理器与契约不一致，属实现 bug；把 zod 明细带出去便于定位。
      // 只含字段路径，不含业务数据（隐私规则 13）。
      const detail = output.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      return {
        ok: false,
        error: new ZzError(
          ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR,
          `IPC output is invalid (${channel}) ${detail}`,
        ).toPayload(),
      };
    }
    return { ok: true, data: output.data as IpcOutput<C> };
  } catch (cause) {
    return { ok: false, error: toErrorPayload(cause) };
  }
}

const APP_CHANNELS: IpcChannel[] = [
  'app.getInfo',
  'app.echo',
  'app.pickDirectory',
  'app.pickSavePath',
  'app.openExternal',
];

function channelNotFound(channel: string): IpcResult<unknown> {
  return {
    ok: false,
    error: new ZzError(
      ZZ_ERROR_CODES.ZZ_CHANNEL_NOT_FOUND,
      `unknown channel: ${channel}`,
    ).toPayload(),
  };
}

async function dispatch(channel: IpcChannel, raw: unknown): Promise<IpcResult<unknown>> {
  switch (channel) {
    case 'app.getInfo': {
      const versions = process.versions as Record<string, string | undefined>;
      return handleIpc(channel, raw, () => ({
        product: 'zznote',
        version: app.getVersion(),
        platform: process.platform,
        electron: versions.electron ?? '',
        node: process.versions.node,
      }));
    }
    case 'app.echo':
      return handleIpc(channel, raw, (input) => ({ message: input.message }));
    case 'app.pickSavePath': {
      return handleIpc(channel, raw, async (input) => {
        const result = await dialog.showSaveDialog({
          title: input.title,
          defaultPath: input.defaultName,
          filters: input.filters,
        });
        return { path: result.canceled ? null : (result.filePath ?? null) };
      });
    }
    case 'app.pickDirectory':
      return handleIpc(channel, raw, async (input) => {
        // 目录选择必须由主进程弹框：renderer 无 Node 权限，也不该直接接触文件系统。
        const result = await dialog.showOpenDialog({
          title: input.title,
          properties: ['openDirectory', 'createDirectory'],
        });
        return { path: result.canceled ? null : (result.filePaths[0] ?? null) };
      });
    case 'app.openExternal':
      return handleIpc(channel, raw, async (input) => {
        /**
         * 只允许打开**白名单协议**的外部地址。
         *
         * renderer 能调这个通道，不校验的话等于给它一个「打开任意 URL」的能力——
         * `file://` 能读本地文件、自定义协议能触发别的应用。http/https 交给系统浏览器，
         * 收银台地址已由 `@zznote/platform` 的 `paymentUrl` 校验过域名。
         */
        let url: URL;
        try {
          url = new URL(input.url);
        } catch {
          throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '地址无效');
        }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
          throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '只允许打开 http/https 链接');
        }
        await shell.openExternal(url.toString());
        return { opened: true };
      });
    default:
      return channelNotFound(channel);
  }
}

/**
 * 每个登记的通道都必须有处理器：app.* 在这里，其余由各自模块注入
 * （CORE-01 的 vault.* 见 vault-ipc.ts）。启动时缺一个就报错，避免静默失效。
 */
export function registerIpc(extra: Partial<Record<IpcChannel, IpcHandler>> = {}): void {
  const missing = IPC_CHANNELS.filter(
    (channel) => !APP_CHANNELS.includes(channel) && !extra[channel],
  );
  if (missing.length > 0) {
    throw new Error(`[ipc] missing handlers: ${missing.join(', ')}`);
  }
  for (const channel of IPC_CHANNELS) {
    const handler = extra[channel];
    ipcMain.handle(channel, (event, raw: unknown) =>
      handler ? handler(raw, event) : dispatch(channel, raw),
    );
  }
}
