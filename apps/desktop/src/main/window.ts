import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { BrowserWindow, app, shell } from 'electron';

import { zhCN } from '../renderer/i18n/zh-CN';
import { logger } from './logger';
import { APP_URL, isAppUrl } from './protocol';

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

const stateFile = (): string => path.join(app.getPath('userData'), 'window-state.json');

function loadState(): WindowState | null {
  try {
    return JSON.parse(readFileSync(stateFile(), 'utf8')) as WindowState;
  } catch {
    return null;
  }
}

function saveState(win: BrowserWindow): void {
  const file = stateFile();
  const tmp = `${file}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(win.getBounds()), 'utf8');
    renameSync(tmp, file);
  } catch {
    logger.warn('[window] 窗口位置保存失败');
  }
}

/** shell.openExternal 只放行 http(s) 与 mailto（AGENTS.md 硬性规则 6）。 */
function isAllowedExternal(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export function openExternal(raw: string): void {
  if (!isAllowedExternal(raw)) {
    logger.warn('[window] 拒绝非白名单外链');
    return;
  }
  void shell.openExternal(raw);
}

export function createMainWindow(distDir: string): BrowserWindow {
  const state = loadState();
  /*
    开发版标题带后缀，**并且要挡住渲染进程的覆盖**。

    起因是一个真实的混淆：本机 `/Applications` 里装着**旧版 v2.6.0**
    （`tailingai_desktop-test`，产品名同样是「知周AI笔记」），开发版窗口
    与它长得一样、连标题都一样，于是「跑 `pnpm dev` 后看到的还是老界面」
    这种情况根本分不清是没构建成功，还是看错了窗口。

    为什么不能只靠 `new BrowserWindow({ title })`：渲染进程的
    `<title>` 加载完会触发 `page-title-updated`，Electron 默认拿它覆盖
    窗口标题（实测 `getTitle()` 会变回不带后缀的）。所以要在事件里
    `preventDefault()` 再显式设一次。
  */
  const isDev = process.env.ZZNOTE_DEV === '1';
  const icon = path.join(distDir, 'icon.png');
  if (!app.isPackaged) app.dock?.setIcon(icon);
  const win = new BrowserWindow({
    width: state?.width ?? 1100,
    height: state?.height ?? 720,
    x: state?.x,
    y: state?.y,
    minWidth: 720,
    minHeight: 480,
    title: isDev ? `${zhCN.appName}（开发版）` : zhCN.appName,
    icon,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 16 } } : {}),
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(distDir, 'preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  if (isDev) {
    win.on('page-title-updated', (event) => {
      event.preventDefault();
      win.setTitle(`${zhCN.appName}（开发版）`);
    });
  }

  win.once('ready-to-show', () => win.show());
  win.on('close', () => saveState(win));

  win.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  void win.loadURL(APP_URL);
  return win;
}
