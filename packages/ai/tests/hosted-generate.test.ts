import { describe, expect, it, vi } from 'vitest';
import { generateHosted } from '../src/hosted-generate';
import { HOSTED_SERVICE } from '../src/hosted';
const wallet = { availableMicros: 999, reservedMicros: 0, rechargedMicros: 1000, spentMicros: 1 };
function setup(body: string) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer private-session');
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response(
      String(url).endsWith('/quote') ? JSON.stringify({ maxChargeMicros: 100 }) : body,
    );
  });
  const options = {
    service: HOSTED_SERVICE,
    key: 'private-session',
    messages: [{ role: 'user' as const, content: 'test' }],
    fetchImpl,
  };
  return { calls, options };
}
describe('PLT-07 pasteguana hosted protocol', () => {
  it('quotes then streams NDJSON, succeeds only with a settlement receipt', async () => {
    const { calls, options } = setup(
      JSON.stringify({ type: 'delta', text: '回答' }) +
        '\n' +
        JSON.stringify({ type: 'done', chargedMicros: 1, wallet }) +
        '\n',
    );
    const onText = vi.fn();
    expect((await generateHosted({ ...options, onText })).text).toBe('回答');
    expect(onText).toHaveBeenCalledWith('回答');
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['quote', 'generate']);
    expect(calls[1]?.body.maxChargeMicros).toBe(100);
    expect(calls[1]?.body.requestId).toMatch(/^[a-f0-9-]{36}$/i);
  });
  it('does not accept an interrupted stream as a completed charge', async () => {
    const { options } = setup('{"type":"delta","text":"部分"}\n');
    await expect(generateHosted(options)).rejects.toThrow('未完成');
  });
  it('never auto-retries balance failure or leaks arbitrary server error text', async () => {
    const { options } = setup('');
    options.fetchImpl.mockResolvedValue(
      new Response('{"error":"余额不足 private-session 用户正文"}', { status: 400 }),
    );
    await expect(generateHosted(options)).rejects.toThrow('积分不足');
    expect(options.fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('recognizes an insufficient-credit terminal event without leaking its raw message', async () => {
    const { options } = setup('{"type":"error","message":"余额不足 private-session"}\n');
    await expect(generateHosted(options)).rejects.toThrow('积分不足');
  });
  it('stops before network when already cancelled', async () => {
    const { options } = setup('');
    await expect(generateHosted({ ...options, signal: AbortSignal.abort() })).rejects.toThrow();
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });
});
