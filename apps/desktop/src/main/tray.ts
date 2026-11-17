import { Menu, Tray, app, nativeImage, type BrowserWindow } from 'electron';

import { zhCN } from '../renderer/i18n/zh-CN';
import { logger } from './logger';

/** mac 用系统模板图标（template image）；其他平台等 M0-03 提供打包图标后再补。 */
export function createTray(getWindow: () => BrowserWindow | null): Tray | null {
  try {
    const image =
      process.platform === 'darwin'
        ? nativeImage.createFromNamedImage('NSActionTemplate')
        : nativeImage.createEmpty();
    if (image.isEmpty()) return null;
    image.setTemplateImage(true);

    const tray = new Tray(image);
    tray.setToolTip(zhCN.trayTooltip);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: zhCN.trayShow,
          click: () => {
            const win = getWindow();
            win?.show();
            win?.focus();
          },
        },
        { type: 'separator' },
        { label: zhCN.trayQuit, click: () => app.quit() },
      ]),
    );
    return tray;
  } catch {
    logger.warn('[tray] 托盘创建失败，主窗口不受影响');
    return null;
  }
}
