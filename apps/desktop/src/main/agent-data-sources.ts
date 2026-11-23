import { z } from 'zod';
import type { AgentWebSource } from '@zznote/shared';
import { agentWebKey } from './agent-web-settings';

async function boundedJson(
  url: URL,
  signal: AbortSignal,
  fetcher: typeof fetch,
  headers?: Record<string, string>,
): Promise<unknown> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  try {
    const response = await fetcher(url, {
      ...(headers ? { headers } : {}),
      signal: stop,
      redirect: 'error',
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error();
    let bytes = 0;
    let text = '';
    const decoder = new TextDecoder('utf-8', { fatal: true });
    try {
      if (!response.ok) throw new Error();
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 256 * 1024) throw new Error();
        text += decoder.decode(part.value, { stream: true });
      }
      return JSON.parse(text + decoder.decode());
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } catch {
    signal.throwIfAborted();
    throw new Error('数据源暂不可用，请检查密钥与账户权限。');
  }
}

const LocationSchema = z.object({
  name: z.string().min(1).max(120),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  country: z.string().max(100).optional(),
  admin1: z.string().max(120).optional(),
  admin2: z.string().max(120).optional(),
  population: z.number().nonnegative().optional(),
});
const ForecastSchema = z.object({
  timezone: z.string().min(1).max(80),
  current: z.object({
    time: z.string().max(32),
    temperature_2m: z.number(),
    relative_humidity_2m: z.number().nullable(),
    weather_code: z.number().int().nullable(),
    wind_speed_10m: z.number().nullable(),
  }),
  daily: z.object({
    time: z
      .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
      .min(1)
      .max(2),
    temperature_2m_min: z.array(z.number().nullable()).max(2),
    temperature_2m_max: z.array(z.number().nullable()).max(2),
    precipitation_probability_max: z.array(z.number().nullable()).max(2),
    weather_code: z.array(z.number().int().nullable()).max(2),
  }),
});

export async function currentWeather(
  input: { city: string; region?: string | undefined; countryCode?: string | undefined },
  signal: AbortSignal,
  key = agentWebKey('weather'),
  fetcher: typeof fetch = fetch,
) {
  if (!key) throw new Error('天气数据源尚未配置，请在 AI 设置添加 Open-Meteo 密钥。');
  const city = input.city.replace(/^(\p{Script=Han}{2,})市$/u, '$1');
  const geocoding = new URL('https://customer-geocoding-api.open-meteo.com/v1/search');
  geocoding.search = new URLSearchParams({
    name: city,
    count: input.region ? '20' : '5',
    language: /\p{Script=Han}/u.test(input.region ?? input.city) ? 'zh' : 'en',
    apikey: key,
    ...(input.countryCode ? { countryCode: input.countryCode.toUpperCase() } : {}),
  }).toString();
  const locations = z
    .object({ results: z.array(LocationSchema).max(20).optional() })
    .safeParse(await boundedJson(geocoding, signal, fetcher));
  if (!locations.success) throw new Error('无法解析天气地点，请检查数据源密钥。');
  const region = input.region?.toLowerCase();
  const places = (locations.data.results ?? []).filter(
    (place) =>
      !region ||
      [place.country, place.admin1, place.admin2].some((value) =>
        value?.toLowerCase().includes(region),
      ),
  );
  const first =
    places.find((place) => place.name.toLowerCase() === city.toLowerCase()) ?? places[0];
  if (!first) return { value: { error: '找不到这个地点，请提供更完整的城市名。' }, source: null };
  const exact = places.filter((place) => place.name.toLowerCase() === first.name.toLowerCase());
  const sameName = exact.filter(
    (place) =>
      place.country !== first.country ||
      place.admin1 !== first.admin1 ||
      place.admin2 !== first.admin2,
  );
  // Large cities can share a name with much smaller villages in the geocoding catalog.
  const population = first.population ?? 0;
  const dominant =
    population >= 100_000 && sameName.every((place) => population >= 10 * (place.population ?? 0));
  if (sameName.length && !dominant) {
    return {
      value: {
        error: '有多个同名地点，请补充省州或国家。',
        locations: exact
          .slice(0, 5)
          .map(({ name, country, admin1, admin2 }) => ({ name, country, admin1, admin2 })),
      },
      source: null,
    };
  }
  const forecast = new URL('https://customer-api.open-meteo.com/v1/forecast');
  forecast.search = new URLSearchParams({
    latitude: String(first.latitude),
    longitude: String(first.longitude),
    timezone: 'auto',
    current: 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m',
    daily: 'temperature_2m_min,temperature_2m_max,precipitation_probability_max,weather_code',
    forecast_days: '2',
    apikey: key,
  }).toString();
  const result = ForecastSchema.safeParse(await boundedJson(forecast, signal, fetcher));
  if (!result.success) throw new Error('天气数据源未返回可用预报。');
  const { current, daily, timezone } = result.data;
  const location = [
    ...new Set([first.name, first.admin2, first.admin1, first.country].filter(Boolean)),
  ].join(' · ');
  const asOf = `${current.time} ${timezone}`.slice(0, 80);
  const source: AgentWebSource = {
    kind: 'weather',
    title: `Open-Meteo · ${location}`.slice(0, 200),
    url: 'https://open-meteo.com/en/docs',
    excerpt: `${location} 的天气预报。`,
    accessedAt: new Date().toISOString(),
    asOf,
  };
  return {
    source,
    value: {
      location,
      timezone,
      source: 'Open-Meteo 天气模型预报',
      current: {
        time: current.time,
        temperatureC: current.temperature_2m,
        humidityPercent: current.relative_humidity_2m,
        weatherCodeWmo: current.weather_code,
        windKph: current.wind_speed_10m,
      },
      daily: daily.time.map((date, i) => ({
        date,
        lowC: daily.temperature_2m_min[i] ?? null,
        highC: daily.temperature_2m_max[i] ?? null,
        precipitationPercent: daily.precipitation_probability_max[i] ?? null,
        weatherCodeWmo: daily.weather_code[i] ?? null,
      })),
    },
  };
}

const decimal = z
  .union([
    z.number(),
    z
      .string()
      .trim()
      .regex(/^-?\d+(?:\.\d+)?$/),
  ])
  .transform(Number)
  .pipe(z.number().finite());
const StockMatchSchema = z.object({
  symbol: z.string().regex(/^[A-Z0-9][A-Z0-9.-]{0,19}$/i),
  instrument_name: z.string().min(1).max(120),
  exchange: z.string().min(1).max(80),
  mic_code: z.string().regex(/^[A-Z][A-Z0-9]{3}$/i),
  instrument_type: z.string().max(64),
});

const QuoteSchema = z.object({
  symbol: z.string().min(1).max(20),
  name: z.string().max(120).optional(),
  exchange: z.string().min(1).max(80),
  mic_code: z.string().max(12).optional(),
  currency: z.string().min(1).max(8),
  datetime: z.string().min(10).max(40),
  last_quote_at: z.number().int().positive().nullish(),
  timestamp: z.number().int().positive().nullish(),
  close: decimal,
  change: decimal.nullish(),
  percent_change: decimal.nullish(),
  is_market_open: z.boolean().nullish(),
});

export async function currentStockQuote(
  input: {
    symbol?: string | undefined;
    company?: string | undefined;
    micCode?: string | undefined;
  },
  signal: AbortSignal,
  key = agentWebKey('stocks'),
  fetcher: typeof fetch = fetch,
) {
  if (!key) throw new Error('行情数据源尚未配置，请在 AI 设置添加 Twelve Data 密钥。');
  const headers = { Authorization: `apikey ${key}` };
  let symbol = input.symbol?.toUpperCase();
  let micCode = input.micCode?.toUpperCase();
  if (!symbol && input.company) {
    const search = new URL('https://api.twelvedata.com/symbol_search');
    search.search = new URLSearchParams({ symbol: input.company, outputsize: '10' }).toString();
    const payload = z
      .object({ data: z.array(z.unknown()).max(50) })
      .safeParse(await boundedJson(search, signal, fetcher, headers));
    if (!payload.success) throw new Error('无法查询该公司，请提供股票代码及所在市场。');
    const matches = payload.data.data.flatMap((item) => {
      const match = StockMatchSchema.safeParse(item);
      return match.success &&
        /stock|adr|reit/i.test(match.data.instrument_type) &&
        (!micCode || match.data.mic_code === micCode)
        ? [match.data]
        : [];
    });
    const unique = [
      ...new Map(matches.map((item) => [`${item.symbol}/${item.mic_code}`, item])).values(),
    ];
    const first = unique[0];
    if (unique.length !== 1 || !first)
      return {
        source: null,
        value: {
          error: unique.length
            ? '查到多个上市标的，请确认股票代码和交易所。'
            : '找不到匹配的股票，请提供股票代码。',
          matches: unique.slice(0, 5),
        },
      };
    ({ symbol, mic_code: micCode } = first);
  }
  if (!symbol) return { value: { error: '请提供股票代码或公司名。' }, source: null };
  const endpoint = new URL('https://api.twelvedata.com/quote');
  endpoint.search = new URLSearchParams({
    symbol,
    ...(micCode ? { mic_code: micCode } : {}),
  }).toString();
  const response = QuoteSchema.safeParse(await boundedJson(endpoint, signal, fetcher, headers));
  if (
    !response.success ||
    response.data.symbol.toUpperCase() !== symbol ||
    (micCode && response.data.mic_code?.toUpperCase() !== micCode)
  ) {
    throw new Error('行情数据源未返回该证券的可用报价，请核对代码、交易所和账户数据权限。');
  }
  const quote = response.data;
  const stamp = quote.last_quote_at ?? quote.timestamp;
  const asOf =
    stamp && stamp <= 253402300799 ? new Date(stamp * 1000).toISOString() : quote.datetime;
  const source: AgentWebSource = {
    kind: 'stock',
    title: `Twelve Data · ${quote.symbol} · ${quote.exchange}`,
    url: 'https://twelvedata.com/docs/market-data/quote',
    excerpt: `${quote.symbol} ${quote.exchange} 最近可用报价，更新时效由市场和账户权限决定。`,
    accessedAt: new Date().toISOString(),
    asOf,
  };
  return {
    source,
    value: {
      symbol: quote.symbol,
      name: quote.name,
      exchange: quote.exchange,
      micCode: quote.mic_code,
      currency: quote.currency,
      price: quote.close,
      change: quote.change ?? null,
      percentChange: quote.percent_change ?? null,
      date: quote.datetime,
      asOf,
      isMarketOpen: quote.is_market_open ?? null,
      freshness: '最近可用报价，可能延迟或为上一交易日收盘价。',
    },
  };
}
