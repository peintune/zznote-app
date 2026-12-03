/**
 * 错误诊断与脱敏（AI-01，从 pasteguana `lib/ai-errors.js` 移植）。
 *
 * ## 为什么不直接展示服务端返回的错误
 *
 * 错误体可能**回显 API Key**（有些网关会把整个请求头贴回来）、也可能回显用户原文
 * （内容审核类错误常带原始片段）。所以这里做三件事：
 *
 * 1. **只读前 16KB**：错误体可能是个巨大的 HTML 页面。
 * 2. **只保留白名单字段**：`code` / `param` 必须是已知值才展示，其余一律丢弃。
 *    未知 code 有可能是服务端拼进去的任意内容。
 * 3. **归一成一句人话**：不同厂商对同一个问题（模型名错、不支持流式、上下文超限）
 *    的措辞完全不同，靠关键词匹配收敛成 4 种可操作的建议，比原样抛给用户有用得多。
 *
 * 最终展示的信息形态固定为：
 * `人话建议（HTTP 401；错误码 invalid_api_key）` —— 前半句告诉用户怎么办，
 * 括号里给技术支持足够定位的信息，但**不含原文与 Key**。
 */

/** 安全展示的错误码白名单（跨厂商收集，未在其中一律不展示）。 */
const SAFE_CODES = new Set([
  'invalid_request_error',
  'invalid_request',
  'invalid_parameter',
  'unsupported_parameter',
  'model_not_found',
  'invalid_model',
  'context_length_exceeded',
  'insufficient_quota',
  'rate_limit_exceeded',
  'invalid_api_key',
  'authentication_error',
  'permission_denied',
  'not_found',
  'invalid_endpoint',
  'content_filter',
  'server_error',
  'invalid_argument',
]);

/** 安全展示的参数名白名单（同样是白名单，避免回显任意用户输入）。 */
const SAFE_PARAMS = new Set([
  'model',
  'stream',
  'messages',
  'messages.0.role',
  'messages.0.content',
  'temperature',
  'max_tokens',
  'max_completion_tokens',
  'enable_thinking',
  'response_format',
]);

/** 错误体最多读这么多（超过就截断：再读也没信息量）。 */
const MAX_ERROR_BODY = 16_384;
/** 错误 message 最多保留这么多字符。 */
const MAX_MESSAGE = 8_000;

interface ErrorPayload {
  error?: { code?: unknown; type?: unknown; param?: unknown; message?: unknown };
  detail?: unknown;
  code?: unknown;
  type?: unknown;
  param?: unknown;
  message?: unknown;
}

/** 最多读取失败响应的前 16 KB，供分类使用。 */
export async function readErrorBody(response: Response, signal?: AbortSignal): Promise<string> {
  let buffer = '';
  let bytes = 0;

  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        if (signal?.aborted) break;
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value.subarray(0, MAX_ERROR_BODY - bytes), {
          stream: true,
        });
        bytes += chunk.value.byteLength;
        if (bytes >= MAX_ERROR_BODY) break;
      }
      buffer += decoder.decode();
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  return buffer;
}

/** 把失败的响应转成一句可展示的话。 */
export async function describeError(response: Response, signal?: AbortSignal): Promise<string> {
  const buffer = await readErrorBody(response, signal);
  let value: ErrorPayload = {};
  try {
    value = JSON.parse(buffer) as ErrorPayload;
  } catch {
    // 非 JSON（HTML 错误页、纯文本）：只靠状态码判断。
  }

  const error = typeof value.error === 'object' && value.error !== null ? value.error : value;
  const message =
    typeof error.message === 'string'
      ? error.message.slice(0, MAX_MESSAGE)
      : typeof value.detail === 'string'
        ? value.detail.slice(0, MAX_MESSAGE)
        : '';

  const rawCode = error.code ?? error.type;
  const code = typeof rawCode === 'string' && SAFE_CODES.has(rawCode) ? rawCode : '';
  const param = typeof error.param === 'string' && SAFE_PARAMS.has(error.param) ? error.param : '';

  // 关键词匹配用「code + param + message」的拼接，但这段**只用于判断，不用于展示**。
  const clues = `${code} ${param} ${message}`.toLowerCase();

  let reason: string;
  switch (response.status) {
    case 401:
    case 403:
      reason = 'AI 服务拒绝访问，请检查密钥和模型权限。';
      break;
    case 429:
      reason = 'AI 服务限流或额度不足，请稍后手动重试。';
      break;
    case 400:
      reason = '服务拒绝了请求参数，请检查接口地址、模型名称及流式输出设置。';
      break;
    default:
      reason = 'AI 服务请求失败，请稍后手动重试。';
  }

  if (response.status === 400 || response.status === 404 || response.status === 422) {
    if (
      /model_not_found|invalid[ _]model|unknown model|model.{0,80}(not found|does not exist|not exist|not supported|unsupported|unavailable)|模型.{0,30}(不存在|不支持|不可用)/.test(
        clues,
      )
    ) {
      reason = '模型不存在或当前服务不支持此模型，请核对模型名称及账户权限。';
    } else if (
      /stream.{0,50}(not supported|unsupported|not allowed)|unsupported.{0,50}stream/.test(clues) ||
      param === 'stream'
    ) {
      // 这条建议很具体：让用户去关「流式输出」。多数国产网关对非流式支持更好。
      reason = '服务不接受流式输出，请关闭「流式输出」并保存后手动重试。';
    } else if (
      /context_length|max.{0,20}context|too many tokens|context.{0,50}(exceed|too long)|上下文.{0,30}(超出|过长)/.test(
        clues,
      )
    ) {
      reason = '内容超过模型的上下文限制，请缩短原文或 Prompt 后再试。';
    } else if (/invalid.{0,30}(path|endpoint)|route.{0,30}not found/.test(clues)) {
      reason = '服务不接受这个接口路径，请核对实际请求地址。';
    }
  }

  const suffix = [
    `HTTP ${response.status}`,
    code ? `错误码 ${code}` : '',
    param ? `参数 ${param}` : '',
  ]
    .filter((item) => item !== '')
    .join('；');

  return `${reason}（${suffix}）`;
}
