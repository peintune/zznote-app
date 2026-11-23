/* eslint-disable no-undef -- page.evaluate runs in Electron */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { launchApp, seedNote } from './harness.mjs';

const question =
  '结合星桥计划和公开资料城市防汛，查上海天气及 AAPL 报价，导出 HTML、Word 和 PDF 报告。';
const problems = [];
const outbound = [];
const weather = {
  timezone: 'Asia/Shanghai',
  current: {
    time: '2026-11-19T14:30',
    temperature_2m: 17,
    relative_humidity_2m: 74,
    weather_code: 3,
    wind_speed_10m: 15,
  },
  daily: {
    time: ['2026-11-19', '2026-11-20'],
    temperature_2m_min: [12, 9],
    temperature_2m_max: [17, 15],
    precipitation_probability_max: [79, 10],
    weather_code: [3, 1],
  },
};
function tool(name, args) {
  return { id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const send = (value) =>
    response.setHeader('Content-Type', 'application/json').end(JSON.stringify(value));
  try {
    if (url.pathname === '/web') {
      outbound.push('web');
      assert.equal(url.searchParams.get('q'), '城市防汛');
      return send({
        web: {
          results: [
            {
              title: '搜索摘要标题',
              url: 'https://public.example.com/guide',
              description: '摘要里没有正文关键词。',
            },
          ],
        },
      });
    }
    if (url.pathname === '/guide') {
      outbound.push('page');
      return response
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .end(
          '<title>公开防汛指南</title><main><h1>防汛正文</h1><p>建议使用三级响应矩阵。</p><script>脚本不得出现在工具结果</script></main>',
        );
    }
    if (url.pathname === '/geocode') {
      outbound.push('geocoding');
      assert.equal(url.searchParams.get('name'), '上海');
      return send({
        results: [{ name: '上海', country: '中国', latitude: 31.2, longitude: 121.5 }],
      });
    }
    if (url.pathname === '/forecast') {
      outbound.push('weather');
      assert.equal(url.searchParams.get('latitude'), '31.2');
      return send(weather);
    }
    if (url.pathname === '/quote') {
      outbound.push('stocks');
      assert.equal(request.headers.authorization, 'apikey fixture-stock-key');
      assert.equal(url.searchParams.get('symbol'), 'AAPL');
      return send({
        symbol: 'AAPL',
        exchange: 'NASDAQ',
        currency: 'USD',
        datetime: '2026-11-18',
        close: '220.12',
        is_market_open: false,
      });
    }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    const observations = body.messages.filter((message) => message.role === 'tool');
    assert.ok(
      ['research_sources', 'read_web_source', 'get_weather', 'stock_quote'].every((name) =>
        body.tools.some((entry) => entry.function.name === name),
      ),
    );
    let pending;
    switch (observations.length) {
      case 0:
        pending = [tool('research_sources', { localQuery: '星桥计划', webQuery: '城市防汛' })];
        break;
      case 1: {
        const { local, web } = JSON.parse(observations[0].content);
        assert.match(local.matches[0].snippet, /内部已完成演练/);
        assert.equal(web.results[0].citation, 1);
        pending = [tool('read_web_source', { citation: 1 })];
        break;
      }
      case 2: {
        const read = JSON.parse(observations[1].content);
        assert.equal(read.citation, 1);
        assert.match(read.text, /三级响应矩阵/);
        assert.doesNotMatch(read.text, /脚本不得/);
        pending = [tool('get_weather', { city: '上海' }), tool('stock_quote', { symbol: 'AAPL' })];
        break;
      }
      case 4:
        assert.match(observations[2].content, /Asia\/Shanghai/);
        assert.match(observations[3].content, /"currency":"USD"/);
        pending = [
          tool('render_document', {
            title: '星桥调研报告',
            markdown: '内部已完成演练 [1]，公开指南建议三级响应矩阵（网页 1）。',
            formats: ['html', 'docx', 'pdf'],
          }),
        ];
        break;
      default:
        assert.equal(observations.length, 5);
        assert.ok(
          JSON.parse(observations[4].content).formats.every(({ status }) => status === 'ready'),
        );
    }
    return send({
      choices: [
        {
          message: pending
            ? { content: null, tool_calls: pending }
            : { content: '已生成星桥调研报告。本地记录见 [1]，公开指南见网页 1。' },
          finish_reason: pending ? 'tool_calls' : 'stop',
        },
      ],
    });
  } catch (error) {
    problems.push(error);
    response.writeHead(500).end();
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let running;
try {
  const port = server.address().port;
  running = await launchApp({
    prefix: 'zz-agent-research-',
    seed: (vault) => seedNote(vault, '星桥计划.md', '# 星桥计划\n\n星桥计划内部已完成演练。'),
  });
  const { app, page, work } = running;
  await app.evaluate(
    ({ dialog }, { port, work }) => {
      process.env.ZZNOTE_BRAVE_SEARCH_API_KEY = 'fixture-web-key';
      process.env.ZZNOTE_OPEN_METEO_API_KEY = 'fixture-weather-key';
      process.env.ZZNOTE_TWELVE_DATA_API_KEY = 'fixture-stock-key';
      const forward = new Map([
        ['api.search.brave.com', '/web'],
        ['customer-geocoding-api.open-meteo.com', '/geocode'],
        ['customer-api.open-meteo.com', '/forecast'],
        ['api.twelvedata.com', '/quote'],
      ]);
      const fetchOriginal = globalThis.fetch;
      globalThis.fetch = (request, options) => {
        const url = new URL(String(request));
        const target = forward.get(url.hostname);
        return fetchOriginal(
          target ? `http://127.0.0.1:${port}${target}${url.search}` : request,
          options,
        );
      };
      const dns = process.getBuiltinModule('node:dns/promises');
      const lookup = dns.lookup;
      dns.lookup = (host, options) =>
        host === 'public.example.com'
          ? Promise.resolve([{ address: '93.184.215.14', family: 4 }])
          : lookup(host, options);
      const https = process.getBuiltinModule('node:https');
      const http = process.getBuiltinModule('node:http');
      const request = https.request;
      https.request = (options, callback) => {
        if (options.servername !== 'public.example.com') return request(options, callback);
        if (options.hostname !== '93.184.215.14' || options.headers.Host !== 'public.example.com')
          throw new Error('Expected pinned public DNS address');
        return http.request(
          { hostname: '127.0.0.1', port, path: options.path, signal: options.signal },
          callback,
        );
      };
      dialog.showSaveDialog = async (options) => ({
        canceled: false,
        filePath: `${work}/${options.defaultPath}`,
      });
    },
    { port, work },
  );
  const setup = await page.evaluate(
    (endpoint) =>
      window.zz.ai.saveProvider({
        provider: {
          id: 'research-fixture',
          label: '本地测试',
          model: 'test',
          endpoint,
          stream: false,
          timeout: 30,
        },
        sessionOnly: true,
      }),
    `http://127.0.0.1:${port}/v1`,
  );
  assert.equal(setup.ok, true, JSON.stringify(setup));
  const statuses = await page.evaluate(() =>
    Promise.all(
      ['brave', 'weather', 'stocks'].map((provider) => window.zz.ai.agentWebStatus({ provider })),
    ),
  );
  assert.ok(statuses.every((result) => result.ok && result.data.configured && result.data.managed));
  await page.locator('.settings-button').click();
  const settingsNav = page.getByRole('navigation', { name: '设置' });
  await settingsNav.getByRole('button', { name: 'AI 服务' }).click();
  const providerSettings = page.locator('.agent-search-settings');
  await providerSettings.getByRole('heading', { name: '联网与数据源' }).waitFor();
  await providerSettings.getByRole('status').filter({ hasText: '已配置' }).nth(2).waitFor();
  await settingsNav.getByRole('button', { name: '返回' }).click();
  await page.waitForFunction(async () => {
    const result = await window.zz.ai.ask({ question: '星桥计划', forceSearch: true });
    return result.ok && result.data.sources.length > 0;
  });
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  const panel = page.locator('.ask-sidebar');
  const composer = panel.getByRole('textbox', { name: 'AI 助手' });
  await composer.fill(question);
  await composer.press('Enter');
  await panel.getByRole('button', { name: '网页 1 · 公开防汛指南' }).waitFor();
  await panel.getByText('已读取正文', { exact: true }).waitFor();
  await panel.getByText('数据时间 2026-11-19T14:30 Asia/Shanghai').waitFor();
  await panel.getByText('数据时间 2026-11-18', { exact: true }).waitFor();
  const document = panel.locator('.agent-document');
  await document.getByRole('button', { name: '预览正文' }).click();
  const frame = document.frameLocator('iframe');
  await frame.getByRole('heading', { name: '本地知识库来源' }).waitFor();
  await frame.getByRole('heading', { name: '公开网页与数据来源' }).waitFor();
  for (const label of ['HTML', 'Word', 'PDF']) {
    await document.getByRole('button', { name: `保存 ${label}` }).click();
    await document.getByRole('status').filter({ hasText: '成品已保存' }).waitFor();
  }
  const html = readFileSync(path.join(work, '星桥调研报告.html'), 'utf8');
  assert.match(html, /本地知识库来源[\s\S]*星桥计划\.md[\s\S]*公开网页与数据来源/);
  assert.match(html, /公开防汛指南[\s\S]*https:\/\/public\.example\.com\/guide/);
  assert.match(html, /最近可用报价，可能延迟/);
  assert.doesNotMatch(html, /搜索摘要标题|fixture-stock-key/);
  assert.equal(readFileSync(path.join(work, '星桥调研报告.docx')).subarray(0, 2).toString(), 'PK');
  assert.equal(
    readFileSync(path.join(work, '星桥调研报告.pdf')).subarray(0, 5).toString(),
    '%PDF-',
  );
  assert.deepEqual(outbound, ['web', 'page', 'geocoding', 'weather', 'stocks']);
  console.log(
    '[agent-research] mixed retrieval, web body, weather and quote metadata, and cited exports passed',
  );
} catch (error) {
  if (problems.length)
    throw new AggregateError(problems, 'Agent research fixture failed', { cause: error });
  throw error;
} finally {
  await running?.close();
  await new Promise((resolve) => server.close(resolve));
}
