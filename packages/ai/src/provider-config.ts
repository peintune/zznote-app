/**
 * AI 服务配置的类型与校验（AI-01，AI-14 拆出）。
 *
 * 从 `settings.ts` 拆出来：那个文件加上判定服务（`systemone`）后超过 400 行上限。
 * 这里全是**无状态的纯函数与类型**，与「读写磁盘、加密密钥」的 `AiSettings` 类没有依赖，
 * 所以可以单独放一个文件。`settings.ts` 重新导出，外部的导入路径不变。
 */

import { resolveEndpoint, resolveSystemOneEndpoint } from './endpoint';

/** 用途分档（手册 07）。每档有独立的默认模型与参数。 */
export const PURPOSES = ['chat', 'judge', 'complete', 'organize'] as const;
export type Purpose = (typeof PURPOSES)[number];

/**
 * 服务协议（AI-14）。
 *
 * - `chat`：OpenAI 兼容的 `chat/completions`，所有生成类用途都走它；
 * - `systemone`：JEV 判定接口（`POST {base}/systemone`），**只能**用于 `judge`。
 *   它只回 0–1 的相关性分数，不生成文字，所以回答、补全、整理不能指向它。
 */
export const PROVIDER_KINDS = ['chat', 'systemone'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

/** 一个 provider 的配置（不含密钥）。 */
export interface ProviderConfig {
  /** 用户可读的标识。 */
  id: string;
  /** 展示名（`DeepSeek` / `本地 Ollama`）。 */
  label: string;
  /**
   * 规范化后的完整端点。`chat` 为 `…/chat/completions`，
   * `systemone` 为 `…/systemone`。
   */
  endpoint: string;
  model: string;
  /** 是否流式。`systemone` 没有流式，恒为 false。 */
  stream: boolean;
  /** 总超时（秒）。 */
  timeout: number;
  /** 服务协议。旧配置没有这个字段，读取时补成 `chat`。 */
  kind: ProviderKind;
}

/** 加密存储的最小接口（Electron `safeStorage` 的子集，便于测试替身）。 */
export interface SafeStorageLike {
  /** 系统安全后端是否真的可用。Linux 的 `basic_text` 不算。 */
  isEncryptionAvailable(): boolean | Promise<boolean>;
  /** 后端名（可选，用于识别 `basic_text`）。 */
  getSelectedStorageBackend?(): string;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** 对外可见的形状（**不含**密钥）。 */
export interface PublicSettings {
  revision: number;
  providers: (ProviderConfig & { hasKey: boolean })[];
  routing: Record<Purpose, string>;
  /** 系统安全存储是否可用；不可用时界面要提示「只能本次运行保存密钥」。 */
  secure: boolean;
  /** 读取配置文件时的错误（有值时界面应提示重新保存）。 */
  error: string;
}

/** 校验并规范化一个 provider 配置。 */
export function validateProvider(input: {
  id?: unknown;
  label?: unknown;
  endpoint?: unknown;
  model?: unknown;
  stream?: unknown;
  timeout?: unknown;
  kind?: unknown;
}): ProviderConfig {
  // 缺省按 `chat`：旧版本写下的配置与旧调用方都没有这个字段。
  const kind = input.kind === undefined ? 'chat' : input.kind;
  if (kind !== 'chat' && kind !== 'systemone') throw new Error('服务类型无效。');

  const endpoint =
    kind === 'systemone'
      ? resolveSystemOneEndpoint(String(input.endpoint ?? ''))
      : resolveEndpoint(String(input.endpoint ?? ''));
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (model === '' || model.length > 200) {
    throw new Error('请输入 1–200 字的模型名称。');
  }
  const timeout = Number(input.timeout);
  if (!Number.isInteger(timeout) || timeout < 30 || timeout > 600) {
    throw new Error('总超时应为 30–600 秒。');
  }
  if (typeof input.stream !== 'boolean') throw new Error('响应模式无效。');

  // `hosted` 是托管路由的保留 id（AI-02）：用户建的 provider 用它会与
  // 托管路由冲突（路由表指向它时到底是用户的还是平台的？）。
  const id = typeof input.id === 'string' && input.id !== '' ? input.id.slice(0, 64) : 'default';
  if (id === 'hosted') throw new Error('该 id 为内置 AI 保留，请换一个。');
  const label =
    typeof input.label === 'string' && input.label.trim() !== ''
      ? input.label.trim().slice(0, 80)
      : id;

  return {
    id,
    label,
    endpoint,
    model,
    // `systemone` 一次返回完整分数，没有流；不信任调用方传的值。
    stream: kind === 'systemone' ? false : input.stream,
    timeout,
    kind,
  };
}

/** 旧配置里没有 `kind`，读取时补成 `chat`。 */
export function withKind<T extends { kind?: ProviderKind }>(
  provider: T,
): T & { kind: ProviderKind } {
  return { ...provider, kind: provider.kind === 'systemone' ? 'systemone' : 'chat' };
}

/** 一个服务能不能承担某个用途：判定服务只能做 `judge`。 */
export function canServe(provider: Pick<ProviderConfig, 'kind'>, purpose: Purpose): boolean {
  return provider.kind === 'chat' || purpose === 'judge';
}

/** 校验密钥格式（不发出去之前就挡下明显的垃圾）。 */
export function validateKey(key: unknown): string {
  if (typeof key !== 'string' || key.length > 4096 || hasControlChar(key)) {
    throw new Error('API 密钥格式无效。');
  }
  return key;
}

/**
 * 是否含控制字符。
 *
 * 用逐字符判断而不是 `/[\x00-\x1f\x7f]/`：后者会被 ESLint 的 `no-control-regex`
 * 拦下，而这条规则的用意正是「别在正则里写不可见字符」——这里照它的意思做。
 * 控制字符必须拒绝：它们能用于 HTTP header 注入（`\r\n`）。
 */
function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}
