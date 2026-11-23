import { AgentWebSourceSchema, type AgentWebSource } from '@zznote/shared';
import { agentWebKey } from './agent-web-settings';

function clean(text: unknown, limit: number): string {
  return typeof text === 'string'
    ? text
        .replace(/<[^>]*>/g, '')
        .trim()
        .slice(0, limit)
    : '';
}

export async function searchPublicWeb(
  query: string,
  signal: AbortSignal,
  key = agentWebKey(),
  fetcher: typeof fetch = fetch,
): Promise<AgentWebSource[]> {
  if (!key) throw new Error('联网搜索尚未配置，当前无法核实实时信息。');
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.search = new URLSearchParams({ q: query, count: '5', text_decorations: 'false' }).toString();
  try {
    const response = await fetcher(url, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': key },
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      redirect: 'error',
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error();
    }
    const stream = response.body.getReader();
    const decoder = new TextDecoder();
    let body = '';
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await stream.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 256 * 1024) throw new Error();
        body += decoder.decode(value, { stream: true });
      }
    } finally {
      await stream.cancel().catch(() => undefined);
      stream.releaseLock();
    }
    const payload = JSON.parse(body + decoder.decode()) as { web?: { results?: unknown } };
    if (!Array.isArray(payload.web?.results)) return [];
    return payload.web.results.slice(0, 5).flatMap((item: unknown) => {
      if (!item || typeof item !== 'object') return [];
      const entry = item as Record<string, unknown>;
      const parsed = AgentWebSourceSchema.safeParse({
        title: clean(entry.title, 200),
        url: entry.url,
        excerpt: clean(entry.description, 500),
      });
      if (!parsed.success) return [];
      const link = new URL(parsed.data.url);
      return link.username || link.password ? [] : [parsed.data];
    });
  } catch {
    signal.throwIfAborted();
    throw new Error('联网搜索暂时不可用，当前无法核实实时信息。');
  }
}
