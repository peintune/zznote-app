import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createTelemetry } from '../src/main/telemetry-service';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function setup(reply: (url: string, body: Record<string, unknown>) => Response) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-tele-wire-'));
  dirs.push(dir);
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const handle = createTelemetry({
    userDataDir: dir,
    appVersion: 'test',
    initialEnabled: true,
    platformConfig: { baseUrl: 'https://platform.example', product: 'zznote', appVersion: 'test' },
    fetchImpl: async (url, init) => {
      expect(init.redirect).toBe('error');
      const body = JSON.parse(String(init.body));
      calls.push({ url, body });
      return reply(url, body);
    },
  });
  return { handle, calls, dir };
}
it('registers the same installation used by feedback and sends the actual shared events contract', async () => {
  const { handle, calls } = setup(() => Response.json({ ok: true, inserted: 1 }));
  handle.track('search', { mode: 'deep', duration_ms: 2, hits: '<100', judge_calls: 1 });
  await handle.telemetry.flush();
  expect(calls.map((c) => c.url)).toEqual([
    'https://platform.example/zznote/telemetry/register',
    'https://platform.example/zznote/telemetry/events',
  ]);
  expect(calls[0]?.body.installation_id).toBe(handle.status().installationId);
  expect(calls[1]?.body.installation_id).toBe(handle.status().installationId);
  expect(calls[1]?.body.events).toMatchObject([
    {
      event_name: 'search',
      event_props: { hits: 'lt100', mode: 'deep' },
      event_time: expect.any(String),
    },
  ]);
  handle.telemetry.close();
});
it('keeps rejected batches and reuses their ID after a lost acknowledgement, including restart', async () => {
  let failed = true;
  const { handle, calls, dir } = setup((url) =>
    Response.json(
      failed && url.endsWith('/events') ? { error: 'unavailable' } : { ok: true, inserted: 1 },
      { status: failed && url.endsWith('/events') ? 503 : 200 },
    ),
  );
  handle.track('app_start', { cold_start_ms: 1 });
  await handle.telemetry.flush();
  expect(handle.status().queued).toBe(1);
  const id = calls.find((c) => c.url.endsWith('/events'))?.body.batch_id;
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  handle.telemetry.close();
  failed = false;
  const nextCalls: Record<string, unknown>[] = [];
  const restored = createTelemetry({
    userDataDir: dir,
    appVersion: 'test',
    initialEnabled: true,
    platformConfig: { baseUrl: 'https://platform.example', product: 'zznote', appVersion: 'test' },
    fetchImpl: async (url, init) => {
      if (url.endsWith('/events')) nextCalls.push(JSON.parse(String(init.body)));
      return Response.json({ ok: true, inserted: 1 });
    },
  });
  await restored.telemetry.flush();
  expect(nextCalls[0]?.batch_id).toBe(id);
  expect(restored.status().queued).toBe(0);
  restored.telemetry.close();
});
it('does not discard data on 404 or a missing persistence acknowledgement', async () => {
  for (const status of [404, 200]) {
    const { handle } = setup(() => new Response('{}', { status }));
    handle.track('app_start', { cold_start_ms: 1 });
    await handle.telemetry.flush();
    expect(handle.status().queued).toBe(1);
    handle.telemetry.close();
  }
});
