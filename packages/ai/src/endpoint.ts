/**
 * AI 服务地址规范化（AI-01，从 pasteguana `lib/ai-endpoint.js` 移植）。
 *
 * 这一层看起来只是拼 URL，实际是**第一道安全边界**：用户填的地址会被附带
 * 一把 API Key 去请求，所以必须拒绝「看起来像 https 其实不是」的输入。
 *
 * 规则：
 * - 只允许 `https:`；`http:` 仅限本机地址（Ollama / LM Studio / vLLM 常跑在 localhost）；
 * - 地址里不能有账号、查询参数、片段——`https://evil.com/#@real.com` 这类
 *   迷惑写法一旦放行，Key 就会发到意料之外的主机；
 * - 基础地址自动补 `/chat/completions`，兼容「填到 `/v1` 为止」的常见用法。
 */

/** 允许明文 HTTP 的主机（本地推理服务）。 */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** 一段用户可读的错误信息。调用方直接展示，不要拼接技术细节。 */
export class EndpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EndpointError';
  }
}

/**
 * 把用户输入的地址规范成完整的 `chat/completions` 端点。
 *
 * 支持四种输入形态：
 * - `https://api.example.com`            → `.../v1/chat/completions`
 * - `https://api.example.com/v1`        → `.../v1/chat/completions`
 * - `https://api.example.com/v1/chat/completion`  → 补 `s`（常见笔误）
 * - `https://api.example.com/v1/chat/completions` → 原样
 */
export function resolveEndpoint(value: string | URL): string {
  let url: URL;
  try {
    url = new URL(typeof value === 'string' ? value.trim() : value);
  } catch {
    throw new EndpointError('请输入 AI 服务的完整 HTTPS 地址或基础地址。');
  }

  const loopback = LOOPBACK.has(url.hostname);
  const protocolOk = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
  if (!protocolOk || url.username || url.password || url.search || url.hash) {
    throw new EndpointError(
      '服务地址需要 HTTPS（仅本机地址允许 HTTP）。地址不能包含账号、查询参数或片段。',
    );
  }

  const route = url.pathname.replace(/\/+$/, '');
  if (!route) {
    url.pathname = '/v1/chat/completions';
  } else if (/\/v\d+$/.test(route)) {
    url.pathname = `${route}/chat/completions`;
  } else if (/\/chat\/completion$/.test(route)) {
    // 少打一个 s 是最常见的输入错误，直接纠正比让用户面对 404 更好。
    url.pathname = `${route}s`;
  } else if (!/\/chat\/completions$/.test(route)) {
    // 既不是基础地址也不是已知端点：当作基础地址补全，
    // 但保留用户原有路径前缀（很多自建网关是 `https://gw/team-a/v1`）。
    url.pathname = `${route}/chat/completions`;
  }

  return url.toString();
}

/**
 * 把用户输入的地址规范成 JEV 判定接口 `…/systemone`（AI-14）。
 *
 * 安全规则与 `resolveEndpoint` 完全一致（同一把 Key 会发到这个地址），
 * 只有路径补全不同：
 * - `https://gw.example.com/v1`            → `.../v1/systemone`
 * - `https://gw.example.com`               → `.../v1/systemone`
 * - `https://gw.example.com/v1/systemone`  → 原样
 *
 * 用户若把聊天地址（`…/chat/completions`）粘了过来，直接拒绝而不是替他改写：
 * 那说明他把判定服务当聊天服务了，静默改写会让他以为两者是同一个东西。
 */
export function resolveSystemOneEndpoint(value: string | URL): string {
  let url: URL;
  try {
    url = new URL(typeof value === 'string' ? value.trim() : value);
  } catch {
    throw new EndpointError('请输入判定服务的完整 HTTPS 地址或基础地址。');
  }

  const loopback = LOOPBACK.has(url.hostname);
  const protocolOk = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
  if (!protocolOk || url.username || url.password || url.search || url.hash) {
    throw new EndpointError(
      '服务地址需要 HTTPS（仅本机地址允许 HTTP）。地址不能包含账号、查询参数或片段。',
    );
  }

  const route = url.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions?$/.test(route)) {
    throw new EndpointError('判定服务不是聊天接口，请填基础地址（如 https://host/v1）。');
  }
  if (!route) {
    url.pathname = '/v1/systemone';
  } else if (!/\/systemone$/.test(route)) {
    url.pathname = `${route}/systemone`;
  }
  return url.toString();
}
