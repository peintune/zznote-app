/**
 * ai.* 的配置类 IPC 处理器（AI-09）。
 *
 * ## 安全边界（这个文件的主要职责）
 *
 * **密钥只进不出。**
 * - `ai.saveProvider` 收 `key`，转手交给 `AiSettings.saveProvider()`；后者
 *   用 `safeStorage` 加密后落盘（或仅存内存）。
 * - `ai.getSettings` 返回的 provider **只有 `hasKey` 布尔**，连加密后的
 *   base64 都不给——renderer 不需要解密能力，给了就多一个泄露面。
 *
 * 这条边界靠两处保证：
 * 1. `AiSettings.public()` 本身就不含 `encryptedKey`（AI-01 已实现）；
 * 2. IPC 契约里 `ai.getSettings` 的 output schema 是 `.strict()` 的，
 *    多一个字段就校验失败。
 *
 * ## 为什么写操作只返回 revision
 *
 * 界面每次改完都要重新拉一份完整设置（一个请求），但如果每个写操作都把
 * 完整设置塞回返回值，「密钥字段」这类东西就多一条被顺带带出去的路径。
 * 只回 revision 更省，也更容易审。
 */

import type { IpcInput, IpcOutput } from '@zznote/shared';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';

import { probeSystemOne } from '@zznote/ai';

import { aiSettings } from './ai-service';
import { agentWebStatus, saveAgentWebKey } from './agent-web-settings';
import { handleIpc } from './ipc';

/** 取配置仓库，未初始化则报错。 */
function requireSettings() {
  const settings = aiSettings();
  if (!settings) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, 'AI 服务尚未初始化，请重启应用');
  }
  return settings;
}

export function aiGetSettings(): IpcOutput<'ai.getSettings'> {
  const pub = requireSettings().public();
  return {
    revision: pub.revision,
    providers: pub.providers.map((provider) => ({
      id: provider.id,
      label: provider.label,
      endpoint: provider.endpoint,
      model: provider.model,
      stream: provider.stream,
      timeout: provider.timeout,
      kind: provider.kind,
      hasKey: provider.hasKey,
    })),
    routing: pub.routing,
    secure: pub.secure,
    error: pub.error,
  };
}

export async function aiSaveProvider(
  input: IpcInput<'ai.saveProvider'>,
): Promise<IpcOutput<'ai.saveProvider'>> {
  const settings = requireSettings();
  try {
    const pub = await settings.saveProvider({
      provider: input.provider,
      ...(input.key === undefined ? {} : { key: input.key }),
      ...(input.sessionOnly === undefined ? {} : { sessionOnly: input.sessionOnly }),
      ...(input.clearKey === undefined ? {} : { clearKey: input.clearKey }),
      ...(input.revision === undefined ? {} : { revision: input.revision }),
    });
    return { revision: pub.revision };
  } catch (caught) {
    // `AiSettings` 抛的是**给用户看的**中文消息（比如「系统安全存储不可用，
    // 请勾选仅本次运行保存密钥」）。直接透出去比包一层通用文案有用得多。
    throw new ZzError(
      ZZ_ERROR_CODES.ZZ_INVALID_INPUT,
      caught instanceof Error ? caught.message : '保存失败',
    );
  }
}

export async function aiRemoveProvider(
  input: IpcInput<'ai.removeProvider'>,
): Promise<IpcOutput<'ai.removeProvider'>> {
  const pub = await requireSettings().removeProvider(input.id);
  return { revision: pub.revision };
}

export async function aiSetRouting(
  input: IpcInput<'ai.setRouting'>,
): Promise<IpcOutput<'ai.setRouting'>> {
  const pub = await requireSettings().setRouting(input.routing);
  return { revision: pub.revision };
}

/**
 * 连接测试（AI-14）：只测已保存的判定服务。
 *
 * 取凭据走 `credentials()`，所以地址与密钥都在主进程里配对，renderer 传不进来。
 * 聊天服务不在这里测——那条路径有自己的错误展示，且测试它要真的生成一段文字。
 */
export async function aiTestProvider(
  input: IpcInput<'ai.testProvider'>,
): Promise<IpcOutput<'ai.testProvider'>> {
  const settings = requireSettings();
  const provider = settings.public().providers.find((item) => item.id === input.id);
  if (!provider) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '没有找到这个服务，请重新打开设置。');
  }
  if (provider.kind !== 'systemone') {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '只有判定服务支持连接测试。');
  }

  const started = Date.now();
  try {
    const { service, key } = await settings.credentialsFor(provider.id);
    const result = await probeSystemOne({
      endpoint: service.endpoint,
      model: service.model,
      key,
      timeout: service.timeout,
    });
    return { ok: result.ok, message: result.message, ms: Date.now() - started };
  } catch (caught) {
    // 取不到密钥（没填、解不开）：这是用户能处理的配置问题，原因本身就是给用户看的。
    return {
      ok: false,
      message: caught instanceof Error ? caught.message : '无法读取服务配置。',
      ms: Date.now() - started,
    };
  }
}

export const aiConfigHandlers = {
  'ai.agentWebStatus': (raw: unknown) =>
    handleIpc('ai.agentWebStatus', raw, (input) => agentWebStatus(input.provider)),
  'ai.saveAgentWebKey': (raw: unknown) =>
    handleIpc('ai.saveAgentWebKey', raw, (input) => saveAgentWebKey(input.key, input.provider)),
  'ai.getSettings': (raw: unknown) => handleIpc('ai.getSettings', raw, aiGetSettings),
  'ai.saveProvider': (raw: unknown) => handleIpc('ai.saveProvider', raw, aiSaveProvider),
  'ai.testProvider': (raw: unknown) => handleIpc('ai.testProvider', raw, aiTestProvider),
  'ai.removeProvider': (raw: unknown) => handleIpc('ai.removeProvider', raw, aiRemoveProvider),
  'ai.setRouting': (raw: unknown) => handleIpc('ai.setRouting', raw, aiSetRouting),
};
