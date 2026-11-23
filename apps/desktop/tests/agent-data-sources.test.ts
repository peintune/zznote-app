import { expect, it, vi } from 'vitest';
import { currentStockQuote, currentWeather } from '../src/main/agent-data-sources';

const weather = {
  timezone: 'Asia/Shanghai',
  current: {
    time: '2026-11-19T16:30',
    temperature_2m: 14.7,
    relative_humidity_2m: 66,
    weather_code: 3,
    wind_speed_10m: 12,
  },
  daily: {
    time: ['2026-11-19', '2026-11-20'],
    temperature_2m_min: [12, 9],
    temperature_2m_max: [17, 15],
    precipitation_probability_max: [79, 10],
    weather_code: [3, 1],
  },
};
const innerSignal = new AbortController().signal;
const first = { name: '上海', country: '中国', admin1: '上海', latitude: 31.2, longitude: 121.5 };

it('geocodes on the configured customer API and retains local forecast time and units', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        results: [
          { ...first, population: 24874500 },
          { ...first, admin1: '浙江', admin2: '绍兴' },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json(weather));
  const result = await currentWeather(
    { city: '上海市', countryCode: 'cn' },
    innerSignal,
    'weather-fixture',
    fetcher,
  );
  const [geocode, forecast] = fetcher.mock.calls.map(([request]) => new URL(String(request)));
  expect(geocode?.host).toBe('customer-geocoding-api.open-meteo.com');
  expect(geocode?.searchParams.get('name')).toBe('上海');
  expect(geocode?.searchParams.get('countryCode')).toBe('CN');
  expect(forecast?.host).toBe('customer-api.open-meteo.com');
  expect(forecast?.searchParams.get('longitude')).toBe('121.5');
  expect(result.source).toMatchObject({ kind: 'weather', asOf: '2026-11-19T16:30 Asia/Shanghai' });
  expect(result.value).toMatchObject({
    daily: [{ date: '2026-11-19', highC: 17, precipitationPercent: 79 }, { date: '2026-11-20' }],
  });
  expect(JSON.stringify(result)).not.toContain('weather-fixture');
});

it('asks about ambiguous weather locations without requesting a forecast', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ results: [first, { ...first, admin1: '其他地区' }] }));
  expect(await currentWeather({ city: '上海' }, innerSignal, 'fixture', fetcher)).toMatchObject({
    source: null,
    value: { error: expect.stringContaining('同名') },
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('preserves currency, quote timestamp and closed market state without exposing the API key', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      symbol: 'AAPL',
      exchange: 'NASDAQ',
      mic_code: 'XNAS',
      currency: 'USD',
      datetime: '2026-11-18',
      last_quote_at: 1795035600,
      close: '220.12',
      percent_change: '-0.25',
      is_market_open: false,
    }),
  );
  const result = await currentStockQuote(
    { symbol: 'aapl', micCode: 'XNAS' },
    innerSignal,
    'quote-fixture',
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledWith(
    new URL('https://api.twelvedata.com/quote?symbol=AAPL&mic_code=XNAS'),
    expect.objectContaining({ headers: { Authorization: 'apikey quote-fixture' } }),
  );
  expect(result).toMatchObject({
    source: { kind: 'stock', asOf: new Date(1795035600 * 1000).toISOString() },
    value: {
      price: 220.12,
      currency: 'USD',
      exchange: 'NASDAQ',
      isMarketOpen: false,
      freshness: expect.stringContaining('可能延迟'),
    },
  });
  expect(JSON.stringify(result)).not.toContain('quote-fixture');
});

it('does not fetch a quote when company name lookup returns multiple stocks', async () => {
  const stock = {
    symbol: 'TEST',
    instrument_name: 'Test Holdings',
    exchange: 'NASDAQ',
    mic_code: 'XNAS',
    instrument_type: 'Common Stock',
  };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ data: [stock, { ...stock, mic_code: 'XNYS' }] }));
  expect(
    await currentStockQuote({ company: 'Test Holdings' }, innerSignal, 'fixture', fetcher),
  ).toMatchObject({
    source: null,
    value: { error: expect.stringContaining('多个'), matches: expect.any(Array) },
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
