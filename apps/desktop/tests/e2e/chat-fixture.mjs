/* eslint-disable no-undef -- page.evaluate executes in the renderer */
// Small local provider for UI tests; never calls a hosted account or model.
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
export async function chatFixture(page) {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const system = body.messages[0].content;
    const user = body.messages.at(-1).content;
    let text = '请参考相关笔记中的说明。[1]';
    if (system.includes('独立问题')) text = user.replace(/^本轮问题：/, '');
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
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const saved = await page.evaluate(
    (endpoint) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'local-ui-fixture',
          label: '本地测试模型',
          endpoint,
          model: 'test',
          stream: false,
          timeout: 30,
        },
        key: '',
        sessionOnly: true,
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(saved.ok, true, JSON.stringify(saved));
  return async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
}
