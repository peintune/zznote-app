// ported from pasteguana/lib/platform-reporting.js @8252ba8
import type { PlatformConfig, TelemetryBatch } from '@zznote/platform';
interface Options {
  config: PlatformConfig;
  installationId: () => string;
  platform: string;
  arch: string;
  osVersion: string;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}
const bucket: Record<string, string> = {
  '<100': 'lt100',
  '<1k': 'lt1k',
  '<10k': 'lt10k',
  '>=10k': 'gte10k',
};
export function telemetryTransport(options: Options) {
  const base = options.config.baseUrl.replace(/\/+$/, '') + '/' + options.config.product;
  const fetcher = options.fetchImpl ?? ((url: string, init: RequestInit) => fetch(url, init));
  async function post(route: string, body: unknown) {
    const response = await fetcher(base + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-App-Version': options.config.appVersion },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const result: unknown = await response.json();
    if (
      !response.ok ||
      !result ||
      typeof result !== 'object' ||
      !('ok' in result) ||
      result.ok !== true
    )
      throw new Error('Telemetry not acknowledged');
  }
  return async (batch: TelemetryBatch) => {
    const installation_id = options.installationId();
    await post('/telemetry/register', {
      installation_id,
      app_version: options.config.appVersion,
      platform: options.platform,
      arch: options.arch,
      os_version: options.osVersion,
      telemetry_enabled: true,
    });
    await post('/telemetry/events', {
      installation_id,
      batch_id: batch.batch_id,
      events: batch.events.map((event) => ({
        event_name: event.name,
        event_time: event.time,
        event_props: Object.fromEntries(
          Object.entries(event.props)
            .filter(([key]) => key !== 'frames')
            .map(([key, value]) => [
              key,
              typeof value === 'string' ? (bucket[value] ?? value) : value,
            ]),
        ),
      })),
    });
  };
}
