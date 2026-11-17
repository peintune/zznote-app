/**
 * 法务链接的读取（REL-03）。
 *
 * 从 `resources/config.release.json` 读（发布时由 prepare-release 注入）。
 * 读不到或字段不合法时返回空配置——界面据此不显示链接。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { EMPTY_LEGAL, sanitizeLegalLinks, type LegalLinks } from '@zznote/platform';

/** 发布配置文件（与账号服务读公钥同一份）。 */
const CONFIG_FILE = 'config.release.json';

let cached: LegalLinks | null = null;

/** 读法务链接（缓存：发布配置在运行期不会变）。 */
export function legalLinks(): LegalLinks {
  if (cached !== null) return cached;
  try {
    const file = path.join(process.resourcesPath ?? '', CONFIG_FILE);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { legal?: unknown };
    const legal =
      typeof raw.legal === 'object' && raw.legal !== null
        ? (raw.legal as Record<string, unknown>)
        : {};
    cached = sanitizeLegalLinks(legal);
  } catch {
    // 读不到（开发模式、配置未生成）就是空——不显示链接，不报错。
    cached = { ...EMPTY_LEGAL };
  }
  return cached;
}

/** 仅供测试：清空缓存。 */
export function resetLegalCache(): void {
  cached = null;
}
