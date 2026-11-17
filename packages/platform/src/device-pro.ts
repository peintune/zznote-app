/**
 * 本机 Pro 授权的离线验签（PLT-02，从 pasteguana `device-pro.js` 移植）。
 *
 * ## 为什么是「离线验签」而不是「每次问服务端」
 *
 * 买断制产品的核心承诺是「买了永久能用」。如果每次启动都要联网校验，
 * 断网就等于功能失效——这是用户投诉最多的一类。
 *
 * 所以服务端签发一份**由私钥签名的授权**，客户端用内置公钥验签，
 * 之后完全离线可用。退款/风控由「下次联网时清除授权」处理。
 *
 * ## payload 里每个字段都要校验
 *
 * 只验签名是不够的：攻击者可以拿一份**别人**的合法授权（签名有效）来用。
 * 所以必须校验 `machineId` 与本机一致、`product` 是这个产品、
 * `environment` 是当前环境（防止测试环境的授权用到生产）。
 */

import { randomUUID, sign, verify, type KeyObject } from 'node:crypto';

/** 授权 payload（服务端签发的原始内容）。 */
export interface LicensePayload {
  /** 产品名（防止跨产品复用）。 */
  product: string;
  kind: 'device-pro';
  version: 1;
  tier: 'pro';
  /** 环境：`prod` / `test` / `demo`。 */
  environment: string;
  /** 签发者标识。 */
  issuer: string;
  /** 本机指纹（64 位 hex）。 */
  machineId: string;
  /** 订单号（用于退款时定位）。 */
  orderId: string;
  /** 签发时间（毫秒）。 */
  issuedAt: number;
}

/** 一份授权（payload 与签名都是字符串）。 */
export interface License {
  payload: string;
  signature: string;
}

/** 验签与校验所需的上下文。 */
export interface LicenseContext {
  /** Ed25519 公钥（PEM / Buffer / KeyObject）。 */
  publicKey: string | Buffer | KeyObject;
  /** 本产品名。 */
  product: string;
  /** 期望的环境。 */
  environment: string;
  /** 期望的签发者。 */
  issuer: string;
  /** 本机指纹。 */
  machineId: string;
}

/** 授权无效的原因（用于日志与界面提示区分「过期」与「别的机器的」）。 */
export type LicenseProblem =
  | 'malformed'
  | 'signature'
  | 'product'
  | 'kind'
  | 'version'
  | 'tier'
  | 'environment'
  | 'issuer'
  | 'machine'
  | 'order'
  | 'issuedAt';

/** 校验结果。 */
export type LicenseCheck =
  { ok: true; payload: LicensePayload } | { ok: false; problem: LicenseProblem };

/** 校验失败时抛这个（带具体原因，供界面区分「属于别的设备」与「签名坏了」）。 */
export class LicenseCheckError extends Error {
  constructor(readonly problem: LicenseProblem) {
    super(PROBLEM_MESSAGES[problem]);
    this.name = 'LicenseCheckError';
  }
}

/** payload 长度上限（防止有人塞巨大 JSON 做 DoS）。 */
const MAX_PAYLOAD = 4096;
/** 签名长度上限（Ed25519 签名是 64 字节，base64url 后 86 字符）。 */
const MAX_SIGNATURE = 200;
/** 允许的时钟偏差（服务端可能比本机快一点）。 */
const CLOCK_SKEW_MS = 60_000;

/**
 * 校验一份授权。
 *
 * 顺序有意义：**先验签再解析**。直接 `JSON.parse` 未验签的内容等于把攻击者的
 * 数据喂给解析器；先验签能保证 payload 一定来自我们自己。
 */
export function checkLicense(license: License | null, context: LicenseContext): LicenseCheck {
  if (
    !license ||
    typeof license.payload !== 'string' ||
    license.payload.length === 0 ||
    license.payload.length > MAX_PAYLOAD ||
    typeof license.signature !== 'string' ||
    license.signature.length === 0 ||
    license.signature.length > MAX_SIGNATURE
  ) {
    return { ok: false, problem: 'malformed' };
  }

  let valid: boolean;
  try {
    valid = verify(
      null,
      Buffer.from(license.payload),
      context.publicKey,
      Buffer.from(license.signature, 'base64url'),
    );
  } catch {
    // 公钥格式坏掉也走这里，统一当签名失败（不把异常抛给调用方）。
    valid = false;
  }
  if (!valid) return { ok: false, problem: 'signature' };

  let payload: LicensePayload;
  try {
    payload = JSON.parse(Buffer.from(license.payload, 'base64url').toString()) as LicensePayload;
  } catch {
    return { ok: false, problem: 'malformed' };
  }

  if (payload.product !== context.product) return { ok: false, problem: 'product' };
  if (payload.kind !== 'device-pro') return { ok: false, problem: 'kind' };
  if (payload.version !== 1) return { ok: false, problem: 'version' };
  if (payload.tier !== 'pro') return { ok: false, problem: 'tier' };
  if (payload.environment !== context.environment) return { ok: false, problem: 'environment' };
  if (payload.issuer !== context.issuer) return { ok: false, problem: 'issuer' };
  // 关键：授权是绑机器的。不校验这一条，别人的授权可以直接拿来用。
  if (payload.machineId !== context.machineId) return { ok: false, problem: 'machine' };
  if (!/^[a-f0-9]{64}$/.test(payload.machineId)) return { ok: false, problem: 'machine' };
  if (
    typeof payload.orderId !== 'string' ||
    payload.orderId === '' ||
    payload.orderId.length > 100
  ) {
    return { ok: false, problem: 'order' };
  }
  if (
    !Number.isSafeInteger(payload.issuedAt) ||
    payload.issuedAt <= 0 ||
    payload.issuedAt > Date.now() + CLOCK_SKEW_MS
  ) {
    return { ok: false, problem: 'issuedAt' };
  }

  return { ok: true, payload };
}

/**
 * 签发一份授权（**仅用于测试与本地演示**）。
 *
 * 生产环境的私钥只在服务端，客户端绝不该有私钥。
 * 这里导出是为了让测试能造出「合法授权」而不必依赖服务端。
 */
export function signLicense(
  payload: Omit<LicensePayload, 'issuedAt'> & { issuedAt?: number },
  privateKey: string | Buffer | KeyObject,
): License {
  const full: LicensePayload = { ...payload, issuedAt: payload.issuedAt ?? Date.now() };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const signature = sign(null, Buffer.from(encoded), privateKey).toString('base64url');
  return { payload: encoded, signature };
}

/** 生成一份 Demo 授权（`allowLocalDemo` 时可用，用于开发期）。 */
export function demoPayload(machineId: string, issuer: string): Omit<LicensePayload, 'issuedAt'> {
  return {
    product: 'zznote',
    kind: 'device-pro',
    version: 1,
    tier: 'pro',
    environment: 'demo',
    issuer,
    machineId,
    orderId: `demo-${randomUUID()}`,
  };
}

/** 授权问题的用户可读说明。 */
export const PROBLEM_MESSAGES: Record<LicenseProblem, string> = {
  malformed: '授权文件已损坏，请重新登录后恢复购买。',
  signature: '授权签名校验失败，请重新恢复购买。',
  product: '这份授权属于其他产品。',
  kind: '授权类型不受支持。',
  version: '授权版本过旧，请更新应用后重新恢复购买。',
  tier: '授权等级不是 Pro。',
  environment: '这份授权不属于当前版本渠道。',
  issuer: '授权签发者不匹配。',
  machine: '这份授权属于另一台设备。',
  order: '授权缺少有效订单号。',
  issuedAt: '授权时间异常，请检查系统时间。',
};
