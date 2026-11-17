/**
 * 法务链接的 IPC 处理器（REL-03）。
 */

import { handleIpc } from './ipc';
import { legalLinks } from './legal-service';

/** 法务处理器。 */
export const legalHandlers = {
  'legal.links': (raw: unknown) => handleIpc('legal.links', raw, () => legalLinks()),
};
