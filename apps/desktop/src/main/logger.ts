import path from 'node:path';

import { app } from 'electron';
import log from 'electron-log/main';

/** 日志只放 userData/logs，且禁止记录笔记正文、路径、Key（AGENTS.md 硬性规则 13）。 */
export function configureLogger(): void {
  log.initialize();
  log.transports.file.resolvePathFn = () => path.join(app.getPath('userData'), 'logs', 'main.log');
}

export const logger = log.scope('main');
