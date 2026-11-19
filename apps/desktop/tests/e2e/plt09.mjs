// Account entry, real protocol acknowledgements and visible feedback form.
/* eslint-disable no-undef -- browser/Electron globals */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { launchApp } from './harness.mjs';
let authReady = false,
  feedbackReady = false,
  claimed = false,
  awards = 0;
const requests = [];
const wallet = { availableMicros: 1000000, reservedMicros: 0, rechargedMicros: 0, spentMicros: 0 };
const status = () => ({
  enabled: true,
  pointsPerYuan: 100,
  dailyPoints: 100,
  checkedIn: claimed,
  date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()),
  awardedPoints: 0,
  wallet,
});
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw || '{}');
  requests.push({ path: req.url, body });
  res.setHeader('Content-Type', 'application/json');
  const send = (value, code = 200) => {
    res.statusCode = code;
    res.end(JSON.stringify(value));
  };
  if (req.url === '/auth/code')
    return authReady ? send({ sent: true }) : send({ error: '产品或接口不存在' }, 404);
  if (req.url === '/auth/verify') return send({ token: 'private-plt09-session' });
  if (req.url === '/auth/logout') return send({ ok: true });
  if (req.url === '/pro/restore') return send({ license: null });
  if (req.url === '/account') return send({ wallet });
  if (req.url === '/credits') return send(status());
  if (req.url === '/credits/checkin') {
    assert.equal(req.headers.authorization, 'Bearer private-plt09-session');
    assert.deepEqual(body, {});
    const award = claimed ? 0 : 100;
    if (award) awards++;
    claimed = true;
    return send({ ...status(), awardedPoints: award });
  }
  if (req.url === '/catalog') return send({ paymentAvailable: false, products: {} });
  if (req.url === '/ledger') return send({ items: [] });
  if (req.url === '/feedback')
    return feedbackReady
      ? send({ ok: true, id: body.request_id }, 201)
      : send({ error: '产品或接口不存在' }, 404);
  if (req.url.startsWith('/telemetry/')) return send({ ok: true });
  return send({});
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { app, page, close } = await launchApp({ prefix: 'zzplt09-' });
try {
  await app.evaluate((_electron, base) => {
    const original = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      original(
        String(url).replace('https://supabase-proxy.runjam.app/functions/v1/platform/zznote', base),
        init,
      );
  }, `http://127.0.0.1:${server.address().port}`);
  const reminder = page.locator('.daily-reminder-button');
  await reminder.waitFor();
  const box = await reminder.boundingBox();
  assert.ok(box.x < 40 && box.y > (await page.evaluate(() => window.innerHeight)) / 2);
  await page.getByTitle('收起侧栏', { exact: true }).click();
  const sidebarSwitch = await page.locator('.sidebar-fab').boundingBox();
  assert.ok(box.y + box.height < sidebarSwitch.y, '签到不能挡住侧栏开关');
  await page.locator('.sidebar-fab').click();
  await reminder.click();
  const dialog = page.locator('.ai-account-dialog');
  await dialog.waitFor();
  await dialog.locator('#account-email').fill('new@example.com');
  await dialog.getByRole('button', { name: '发送验证码', exact: true }).click();
  await dialog.getByText('知周在线服务尚未开放，请稍后重试。', { exact: true }).waitFor();
  assert.equal(
    await dialog.getByText('知周在线服务尚未开放，请稍后重试。', { exact: true }).count(),
    1,
  );
  assert.equal(await dialog.locator('#account-email').inputValue(), 'new@example.com');
  authReady = true;
  await dialog.getByRole('button', { name: '发送验证码', exact: true }).click();
  await dialog.locator('#account-code').fill('123456');
  await dialog.getByRole('button', { name: '验证并登录', exact: true }).click();
  await dialog.getByRole('button', { name: '今日已签到', exact: true }).waitFor();
  assert.equal(awards, 1, '从签到入口登录后必须完成签到');
  assert.doesNotMatch(await dialog.innerText(), /20 万|20万|激活码/);
  await dialog.getByRole('button', { name: '关闭账号与积分', exact: true }).click();
  assert.equal(await reminder.count(), 0);
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await page.locator('.ask-account-bar button').click();
  await dialog.getByRole('button', { name: '退出 AI 账号', exact: true }).click();
  await dialog.locator('#account-email').waitFor();
  await dialog.getByRole('button', { name: '关闭账号与积分', exact: true }).click();
  await reminder.waitFor();
  const input = page.locator('.ask-sidebar .search textarea');
  await input.fill('保留这条问题');
  await input.press('Enter');
  await dialog.waitFor();
  assert.equal(await input.inputValue(), '保留这条问题');
  assert.equal(
    requests.some((r) => r.path.startsWith('/ai/')),
    false,
  );
  await dialog.getByRole('button', { name: '配置自己的大模型 / JEV', exact: true }).click();
  await page.getByRole('button', { name: '添加判定服务（JEV）', exact: true }).waitFor();
  await page.getByRole('button', { name: '添加服务', exact: true }).waitFor();
  await page.locator('.settings .nav-item').filter({ hasText: '账号' }).click();
  assert.doesNotMatch(await page.locator('.settings .content').innerText(), /20 万|20万|激活码/);
  await page.locator('.settings .nav-item').filter({ hasText: '关于' }).click();
  const feedback = page.locator('#feedback-content');
  await feedback.scrollIntoViewIfNeeded();
  const style = await feedback.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    border: getComputedStyle(el).borderTopWidth,
    background: getComputedStyle(el).backgroundColor,
  }));
  assert.ok(style.height >= 148);
  assert.equal(style.border, '1px');
  assert.notEqual(style.background, 'rgba(0, 0, 0, 0)');
  await feedback.fill('反馈输入框可见性测试');
  await page.locator('.feedback').getByRole('button', { name: '提交', exact: true }).click();
  await page
    .locator('.feedback')
    .getByText('知周在线服务尚未开放，请稍后重试。', { exact: true })
    .waitFor();
  assert.equal(await feedback.inputValue(), '反馈输入框可见性测试');
  feedbackReady = true;
  await page.locator('.feedback').getByRole('button', { name: '提交', exact: true }).click();
  await page.getByText('已收到，谢谢！', { exact: true }).waitFor();
  assert.equal(await feedback.inputValue(), '');
  const feedbackCalls = requests.filter((r) => r.path === '/feedback');
  assert.equal(feedbackCalls[0].body.request_id, feedbackCalls[1].body.request_id);
  assert.equal((await page.evaluate(() => window.zz.telemetry.status({}))).data.enabled, false);
  await page.screenshot({ path: '../../docs/design/evidence/PLT-09-feedback.png' });
  await page.locator('.settings .nav-item').filter({ hasText: '隐私' }).click();
  await page.getByLabel('发送匿名使用统计', { exact: true }).check();
  assert.equal((await page.evaluate(() => window.zz.daily.open({ date: '2026-11-19' }))).ok, true);
  await page.waitForFunction(async () => {
    const r = await window.zz.telemetry.status({});
    return r.ok && r.data.queued === 0;
  });
  const registration = requests.find((r) => r.path === '/telemetry/register');
  const events = requests.find((r) => r.path === '/telemetry/events');
  assert.ok(registration && events, '真实启动接线必须走注册和事件两个接口');
  assert.equal(registration.body.installation_id, feedbackCalls[0].body.installation_id);
  assert.equal(events.body.installation_id, registration.body.installation_id);
  assert.ok(
    events.body.events.some(
      (e) => e.event_name === 'note_created' && e.event_props.source === 'daily',
    ),
  );
  assert.doesNotMatch(JSON.stringify(events.body), /反馈输入框|保留这条问题|frames|vault/);
  await page.getByLabel('发送匿名使用统计', { exact: true }).uncheck();

  console.log(
    '[e2e] ✅ PLT-09 左下角签到→注册后自动领取、默认 AI 登录守卫、移除激活码、反馈可见与真实回执通过',
  );
} finally {
  await close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
