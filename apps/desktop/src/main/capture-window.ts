/**
 * 全局快速记录小窗（ED-08）。
 *
 * 一个常驻的、隐藏的小窗口：按全局快捷键显示，写完回车保存并隐藏。
 * 常驻而不是每次新建，是因为「按下快捷键到能打字」的延迟决定这个功能好不好用，
 * 新建窗口要再加载一遍页面。
 *
 * ## 几个靠实验定下来的细节（ADR 0097）
 *
 * - **macOS 上用 `type: 'panel'`。** 实测：前台是访达时，普通窗口 `show()` 会把前台应用
 *   抢成本应用，记完一条后用户还得切回去；`panel` 能拿到键盘焦点而不改变前台应用。
 * - **`setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true })`。** 不加这个
 *   参数，macOS 会把应用转成「附件」类型，Dock 图标消失（实测）。
 * - **隐藏的小窗会计入 `BrowserWindow.getAllWindows()`。** `index.ts` 里「没有窗口才重建」
 *   的判断因此要改成只看主窗口，见 `activate` 处理。
 * - 小窗页面与主窗口是同一个 renderer 包（`index.html?view=capture`），只是挂不同的根组件，
 *   所以 CSP、沙箱、preload 完全一致，没有新增一条放宽的路径。
 */

import path from 'node:path';

import { BrowserWindow, screen } from 'electron';
import { CAPTURE_SHOWN_CHANNEL } from '@zznote/shared';

import { logger } from './logger';
import { APP_URL, isAppUrl } from './protocol';

const WIDTH = 560;
const HEIGHT = 202;

export interface CaptureWindow {
  /** 提前创建并加载（保持隐藏）。启动时调用，第一次按快捷键就不用等页面加载。 */
  preload(): void;
  /** 显示（并通知页面清空聚焦）。窗口还在加载时，加载完再显示。 */
  show(): void;
  hide(): void;
  toggle(): void;
  isVisible(): boolean;
  /** 窗口对象（E2E 与「是不是小窗」的判断用）。 */
  window(): BrowserWindow | null;
  destroy(): void;
}

/** 小窗的页面地址：同一个 renderer 包，用查询参数选根组件。 */
export function captureUrl(): string {
  return `${APP_URL}?view=capture`;
}

/** 放在鼠标所在显示器的上三分之一处居中；多显示器时跟着用户的注意力走。 */
export function placeOnActiveDisplay(
  workArea: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: Math.round(workArea.x + (workArea.width - size.width) / 2),
    y: Math.round(workArea.y + workArea.height / 3 - size.height / 2),
  };
}

export function createCaptureWindow(distDir: string): CaptureWindow {
  let win: BrowserWindow | null = null;
  let ready = false;
  let wantShow = false;

  function ensure(): BrowserWindow {
    if (win && !win.isDestroyed()) return win;
    ready = false;
    const created = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      transparent: false,
      backgroundColor: '#ffffff',
      icon: path.join(distDir, 'icon.png'),
      title: '快速记录',
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: {
        preload: path.join(distDir, 'preload/index.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });
    if (process.platform === 'darwin') {
      // 不带 skipTransformProcessType 会让 Dock 图标消失。
      created.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    }

    created.webContents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    created.webContents.once('did-finish-load', () => {
      ready = true;
      if (wantShow) reveal(created);
    });
    // 失焦就收起：这是个「记一句就走」的工具，不该留在屏幕上挡东西。
    // 但 E2E 里窗口不会真的拿到系统焦点，失焦事件没有意义，由调用方决定要不要接。
    created.on('blur', () => {
      if (process.env.ZZNOTE_E2E !== '1') created.hide();
    });
    created.on('closed', () => {
      win = null;
      ready = false;
    });

    void created.loadURL(captureUrl()).catch((error: unknown) => {
      logger.warn('[capture] 小窗加载失败', error);
    });
    win = created;
    return created;
  }

  function reveal(target: BrowserWindow): void {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const { x, y } = placeOnActiveDisplay(display.workArea, { width: WIDTH, height: HEIGHT });
    target.setPosition(x, y, false);
    target.show();
    target.focus();
    target.webContents.send(CAPTURE_SHOWN_CHANNEL);
  }

  return {
    preload() {
      ensure();
    },
    show() {
      const target = ensure();
      wantShow = true;
      if (ready) reveal(target);
    },
    hide() {
      wantShow = false;
      if (win && !win.isDestroyed()) win.hide();
    },
    toggle() {
      if (win && !win.isDestroyed() && win.isVisible()) this.hide();
      else this.show();
    },
    isVisible: () => Boolean(win && !win.isDestroyed() && win.isVisible()),
    window: () => (win && !win.isDestroyed() ? win : null),
    destroy() {
      wantShow = false;
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}
