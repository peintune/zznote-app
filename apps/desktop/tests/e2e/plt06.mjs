// PLT-06: real Electron IPC with an isolated mock platform; never makes a payment.
/* eslint-disable no-undef -- browser and Electron contexts */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { launchApp } from './harness.mjs';

const wallet = {
  availableMicros: 8_000_000,
  reservedMicros: 500_000,
  rechargedMicros: 10_000_000,
  spentMicros: 1_500_000,
};
const calls = [];
let available = true,
  offline = false,
  badCheckout = false;
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const part of req) raw += part;
  const route = req.url;
  calls.push({ route, method: req.method, body: raw });
  res.setHeader('Content-Type', 'application/json');
  if (route === '/catalog')
    return res.end(
      JSON.stringify({
        paymentMode: 'test',
        paymentAvailable: available,
        products: available ? { ai10: { name: 'AI 余额充值', amountMicros: 10_000_000 } } : {},
      }),
    );
  if (route === '/credits')
    return res.end(
      JSON.stringify({
        enabled: false,
        pointsPerYuan: null,
        dailyPoints: 0,
        checkedIn: false,
        date: '2026-11-19',
        awardedPoints: 0,
        wallet,
      }),
    );
  if (route === '/auth/code') return res.end('{"sent":true}');
  if (route === '/auth/verify') return res.end('{"token":"private-e2e-session"}');
  if (route === '/pro/restore') return res.end('{"license":null}');
  if (route === '/auth/logout') return res.end('{}');
  if (!['/account', '/checkout', '/ledger'].includes(route)) return res.end('{}');
  assert.equal(req.headers.authorization, 'Bearer private-e2e-session');
  if (route === '/account') {
    if (offline) {
      res.statusCode = 503;
      return res.end('{}');
    }
    return res.end(JSON.stringify({ wallet, user: { email: 'test@example.com' } }));
  }
  if (route === '/checkout')
    return res.end(
      JSON.stringify({
        orderId: 'order-1',
        checkoutUrl: badCheckout ? 'https://evil.example/pay' : 'https://checkout.waffo.ai/pay',
      }),
    );
  if (route === '/ledger')
    return res.end(
      JSON.stringify({
        items: [
          {
            kind: 'recharge',
            amountMicros: 10_000_000,
            createdAt: 1_700_000_000_000,
            detail: { label: 'private-prompt-must-not-render' },
          },
          { kind: 'usage', amountMicros: -2_000_000, createdAt: 1_700_000_001_000 },
        ],
      }),
    );
  res.statusCode = 404;
  res.end('{}');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { app, page, close } = await launchApp({ prefix: 'zzplt06-' });
try {
  await app.evaluate(({ shell }, base) => {
    const original = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      original(
        String(url).replace('https://supabase-proxy.runjam.app/functions/v1/platform/zznote', base),
        init,
      );
    globalThis.__plt06Opened = [];
    shell.openExternal = async (url) => {
      globalThis.__plt06Opened.push(url);
    };
  }, `http://127.0.0.1:${server.address().port}`);
  await page.keyboard.press('Meta+,');
  await page.locator('.settings .nav-item').filter({ hasText: '账号' }).click();
  await page.getByText('登录上方 AI 账号后，即可查看余额和充值。').waitFor();
  await page.locator('#account-email').fill('test@example.com');
  await page.getByRole('button', { name: '发送验证码', exact: true }).click();
  await page.locator('#account-code').fill('123456');
  await page.getByRole('button', { name: '验证并登录', exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('.wallet-balance strong')?.textContent?.includes('8.00'),
  );
  assert.match(await page.locator('.wallet').innerText(), /支付测试环境/);
  assert.doesNotMatch(
    await page.locator('.settings .account').innerText(),
    /恢复购买|购买 Pro|免费版|Pro（已激活）/,
  );
  assert.equal(await page.locator('.wallet-primary').count(), 1);
  await page.getByRole('button', { name: '充值 ¥10.00', exact: true }).click();
  await page.getByText('等待充值到账', { exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.__plt06Opened), [
    'https://checkout.waffo.ai/pay',
  ]);
  assert.equal(calls.filter((c) => c.route === '/checkout').length, 1);
  const refresh = page.getByRole('button', { name: '刷新积分', exact: true });
  wallet.availableMicros += 10_000_000;
  await refresh.click();
  await page.waitForFunction(() => !document.querySelector('.wallet-quiet')?.disabled);
  assert.equal(await page.getByText('等待充值到账', { exact: true }).count(), 1);
  wallet.rechargedMicros += 10_000_000;
  await refresh.click();
  await page.getByText('充值积分已到账。', { exact: true }).waitFor();
  await page
    .locator('.wallet')
    .screenshot({ path: '../../docs/design/evidence/PLT-06-wallet.png' });
  await page.getByRole('button', { name: '充值与消费明细', exact: true }).click();
  await page.locator('.wallet-ledger tbody tr').first().waitFor();
  assert.equal(await page.locator('.wallet-ledger tbody tr').count(), 2);
  assert.equal(
    (await page.locator('.wallet').innerText()).includes('private-prompt-must-not-render'),
    false,
  );
  assert.equal(
    (await page.evaluate(() => JSON.stringify(window.zz))).includes('private-e2e-session'),
    false,
  );
  offline = true;
  await refresh.click();
  await page.getByText('当前显示上次同步的余额，请联网后刷新。').waitFor();
  assert.match(await page.locator('.wallet-balance strong').innerText(), /18.00/);
  offline = false;
  await refresh.click();
  await page.waitForFunction(() => !document.querySelector('.wallet-quiet')?.disabled);
  badCheckout = true;
  await page.getByRole('button', { name: '充值 ¥10.00', exact: true }).click();
  await page.locator('.wallet-error').filter({ hasText: '支付地址未通过验证' }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.__plt06Opened)).length, 1);
  available = false;
  await refresh.click();
  await page.getByText('充值暂未开放。可先签到领取免费积分，或配置自己的大模型。').waitFor();
  assert.equal(await page.locator('.wallet-primary').count(), 0);
  await page.locator('.settings .nav-item').filter({ hasText: '账号' }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByText('登录上方 AI 账号后，即可查看余额和充值。').waitFor();
  assert.equal(await page.locator('.wallet-balance').count(), 0);
  console.log('[e2e] ✅ PLT-06 登录/余额/充值/到账/明细/离线/恶意URL/未开放/内置AI选择/登出通过');
} finally {
  await close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
