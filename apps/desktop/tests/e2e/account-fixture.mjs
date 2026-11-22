/* eslint-disable no-undef -- renderer/main process evaluate */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
export async function accountFixture(app) {
  const wallet = {
    availableMicros: 1000000,
    reservedMicros: 0,
    rechargedMicros: 0,
    spentMicros: 0,
  };
  const server = createServer(async (req, res) => {
    for await (const _chunk of req) void _chunk;
    res.setHeader('Content-Type', 'application/json');
    const send = (value) => res.end(JSON.stringify(value));
    if (req.url === '/auth/code') return send({ sent: true });
    if (req.url === '/auth/verify') return send({ token: randomUUID() });
    if (req.url === '/pro/restore') return send({ license: null });
    if (req.url === '/auth/logout') return send({ ok: true });
    if (req.url === '/account') return send({ wallet });
    if (req.url === '/catalog')
      return send({ paymentAvailable: false, loginAvailable: true, products: {} });
    if (req.url === '/credits')
      return send({
        enabled: true,
        pointsPerYuan: 100,
        dailyPoints: 100,
        checkedIn: false,
        date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()),
        awardedPoints: 0,
        wallet,
      });
    if (req.url === '/ledger') return send({ items: [] });
    res.statusCode = 404;
    return send({ error: 'unknown local test route' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await app.evaluate((_electron, base) => {
    const original = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      original(
        String(url).replace('https://supabase-proxy.runjam.app/functions/v1/platform/zznote', base),
        init,
      );
  }, `http://127.0.0.1:${server.address().port}`);
  return {
    async login(page) {
      const result = await page.evaluate(async () => {
        await window.zz.account.requestCode({ email: 'history@example.com' });
        return window.zz.account.login({ email: 'history@example.com', code: '123456' });
      });
      assert.equal(result.ok, true);
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
