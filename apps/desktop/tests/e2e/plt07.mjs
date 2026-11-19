// New user -> email registration -> daily credits -> hosted Q&A -> recharge.
/* eslint-disable no-undef -- browser/Electron globals */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { launchApp, seedNote } from './harness.mjs';
const wallet = { availableMicros: 0, reservedMicros: 0, rechargedMicros: 0, spentMicros: 0 };
let claimed = false,
  awards = 0,
  quoted = 0,
  generated = 0,
  checkouts = 0;
const requests = [];
const credits = (awardedPoints = 0) => ({
  enabled: true,
  pointsPerYuan: 100,
  dailyPoints: 100,
  checkedIn: claimed,
  date: '2026-11-19',
  awardedPoints,
  wallet,
});
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw || '{}');
  requests.push({ path: req.url, body });
  res.setHeader('Content-Type', 'application/json');
  const send = (value) => res.end(JSON.stringify(value));
  if (req.url === '/catalog')
    return send({
      paymentMode: 'test',
      paymentAvailable: true,
      products: { ai10: { name: 'AI 积分充值', amountMicros: 10_000_000 } },
    });
  if (req.url === '/auth/code') return send({ sent: true });
  if (req.url === '/auth/verify') return send({ token: 'private-plt07-session' });
  if (req.url === '/pro/restore') return send({ license: null });
  if (req.url === '/auth/logout') return send({ ok: true });
  if (
    ![
      '/credits',
      '/credits/checkin',
      '/account',
      '/ledger',
      '/checkout',
      '/ai/quote',
      '/ai/generate',
    ].includes(req.url)
  )
    return send({});
  assert.equal(req.headers.authorization, 'Bearer private-plt07-session');
  if (req.url === '/account') return send({ wallet });
  if (req.url === '/credits') return send(credits());
  if (req.url === '/credits/checkin') {
    assert.deepEqual(body, {});
    if (!claimed) {
      claimed = true;
      awards++;
      wallet.availableMicros += 1000000;
      return send(credits(100));
    }
    return send(credits());
  }
  if (req.url === '/ledger')
    return send({
      items: [{ kind: 'daily_reward', amountMicros: 1000000, createdAt: Date.now() }],
    });
  if (req.url === '/checkout') {
    checkouts++;
    return send({ orderId: 'test-order', checkoutUrl: 'https://checkout.waffo.ai/pay' });
  }
  if (req.url === '/ai/quote') {
    quoted++;
    return send({ maxChargeMicros: 10000 });
  }
  if (req.url === '/ai/generate') {
    generated++;
    assert.equal(body.maxChargeMicros, 10000);
    assert.match(body.requestId, /^[a-f0-9-]{36}$/);
    res.setHeader('Content-Type', 'application/x-ndjson');
    if (wallet.availableMicros < 10000)
      return res.end(JSON.stringify({ type: 'error', message: '余额不足' }) + '\n');
    const system = body.messages[0].content,
      user = body.messages.at(-1).content;
    let text = '签到后可以使用内置 AI 提问。[1]';
    if (system.includes('证据判定器')) {
      const count = (user.slice(user.indexOf('候选段落')).match(/^\[\d+\]/gm) || []).length;
      text = JSON.stringify({
        items: Array.from({ length: count }, (_, i) => ({
          id: i + 1,
          score: 0.95,
          role: 'answer',
        })),
        sufficient: true,
        missing: '',
      });
    }
    wallet.availableMicros -= 500;
    wallet.spentMicros += 500;
    res.write(JSON.stringify({ type: 'delta', text }) + '\n');
    return res.end(JSON.stringify({ type: 'done', chargedMicros: 500, wallet }) + '\n');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { app, page, close } = await launchApp({
  prefix: 'zzplt07-',
  seed: (vault) =>
    seedNote(
      vault,
      '内置AI指南.md',
      '# 内置AI指南\n\n注册邮箱后每天签到可以领取免费积分，使用内置 AI 提问；积分不足可充值，也可配置自己的大模型和 JEV。',
    ),
});
try {
  await app.evaluate(({ shell }, base) => {
    const original = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      original(
        String(url).replace('https://supabase-proxy.runjam.app/functions/v1/platform/zznote', base),
        init,
      );
    globalThis.__plt07Opened = [];
    shell.openExternal = async (url) => {
      globalThis.__plt07Opened.push(url);
    };
  }, `http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await page.getByRole('button', { name: '登录 / 注册', exact: true }).click();
  let dialog = page.locator('.ai-account-dialog');
  await dialog.waitFor();
  await dialog.locator('#account-email').fill('new@example.com');
  await dialog.getByRole('button', { name: '发送验证码', exact: true }).click();
  await dialog.locator('#account-code').fill('12345678');
  await dialog.getByRole('button', { name: '验证并登录', exact: true }).click();
  await dialog.getByRole('button', { name: '签到领取 100 积分', exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.zz.ai.getSettings({}))).data.providers.length, 0);
  await dialog.getByRole('button', { name: '签到领取 100 积分', exact: true }).click();
  await dialog.getByRole('button', { name: '今日已签到', exact: true }).waitFor();
  assert.equal(awards, 1);
  assert.equal(
    await dialog.getByRole('button', { name: '今日已签到', exact: true }).isDisabled(),
    true,
  );
  await page.waitForFunction(
    () => document.querySelector('.wallet-balance strong')?.textContent === '100 积分',
  );
  await page.getByRole('button', { name: '关闭账号与积分', exact: true }).click();
  await page.waitForFunction(async () => {
    const r = await window.zz.ai.status({});
    return r.ok && r.data.configured;
  });
  const input = page.locator('.ask-sidebar .search textarea');
  await input.fill('如何使用内置AI');
  await input.press('Enter');
  await page
    .getByText('签到后可以使用内置 AI 提问。', { exact: false })
    .first()
    .waitFor({ timeout: 20000 });
  await page.waitForFunction(() => !document.querySelector('.ask-sidebar .stop'));
  assert.ok(generated >= 2);
  assert.equal(quoted, generated);
  assert.ok(wallet.availableMicros < 1000000);
  assert.ok(wallet.spentMicros > 0);
  assert.equal(
    requests.some((r) => r.path === '/ai/chat/completions'),
    false,
  );
  assert.equal((await page.evaluate(() => window.zz.ai.getSettings({}))).data.providers.length, 0);
  wallet.availableMicros = 0;
  await page.getByRole('button', { name: '新建会话', exact: true }).click();
  await input.fill('如何使用内置AI');
  await input.press('Enter');
  await page.locator('.ai-account-dialog').waitFor({ timeout: 20000 });
  dialog = page.locator('.ai-account-dialog');
  await dialog.getByText('积分不足，签到或充值后即可继续使用内置 AI。', { exact: true }).waitFor();
  const recharge = dialog.getByRole('button', {
    name: '充值 ¥10.00 · 获得 1,000 积分',
    exact: true,
  });
  const rechargeBox = await recharge.boundingBox(),
    dialogBox = await dialog.boundingBox();
  assert.ok(
    rechargeBox.y + rechargeBox.height <= dialogBox.y + dialogBox.height,
    '积分不足时充值按钮应直接可见',
  );
  await recharge.click();
  await dialog.getByText('等待充值到账', { exact: true }).waitFor();
  assert.equal(checkouts, 1);
  assert.deepEqual(await app.evaluate(() => globalThis.__plt07Opened), [
    'https://checkout.waffo.ai/pay',
  ]);
  wallet.rechargedMicros += 10_000_000;
  wallet.availableMicros += 10_000_000;
  await dialog.getByRole('button', { name: '刷新积分', exact: true }).click();
  await dialog.getByText('充值积分已到账。', { exact: true }).waitFor();
  await dialog.screenshot({ path: '../../docs/design/evidence/PLT-07-ai-credits.png' });
  await dialog.getByRole('button', { name: '配置自己的大模型 / JEV', exact: true }).click();
  await page.getByRole('button', { name: '添加判定服务（JEV）', exact: true }).waitFor();
  await page.getByRole('button', { name: '添加服务', exact: true }).waitFor();
  console.log(
    '[e2e] ✅ PLT-07 零模型配置邮箱注册、签到积分、估价/生成/结算、余额不足充值、BYOK/JEV入口通过',
  );
} finally {
  await close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
