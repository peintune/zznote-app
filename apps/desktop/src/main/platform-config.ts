import { app } from 'electron';
import type { PlatformConfig } from '@zznote/platform';
export const PLATFORM_BASE = 'https://supabase-proxy.runjam.app/functions/v1/platform';
export function platformConfig(): PlatformConfig {
  return { baseUrl: PLATFORM_BASE, product: 'zznote', appVersion: app.getVersion() };
}
