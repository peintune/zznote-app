import path from 'node:path';

import { app, BrowserWindow, globalShortcut, screen } from 'electron';
import {
  ASSISTANT_NAVIGATION_CHANNEL,
  ASSISTANT_SHORTCUT_CHANGED_CHANNEL,
  ZZ_ERROR_CODES,
  ZzError,
  type AssistantNavigation,
} from '@zznote/shared';

import { createAssistantShortcut } from './assistant-shortcut';
import { handleIpc } from './ipc';
import { logger } from './logger';
import { isE2E } from './paths';
import { APP_URL, isAppUrl } from './protocol';
import { activeVault, activeVaultId } from './vault-service';

export function createAssistantWindow(
  distDir: string,
  showMain: () => BrowserWindow,
  onHidden: () => void,
) {
  let win: BrowserWindow | null = null;
  let ready = false;
  let wanted = false;

  function hide(): void {
    if (!wanted) return;
    wanted = false;
    win?.hide();
    onHidden();
  }

  function show(): void {
    wanted = true;
    const target = win ?? createWindow();
    if (ready) focus(target);
  }

  function toggle(): void {
    if (wanted) hide();
    else show();
  }

  function focus(target: BrowserWindow): void {
    if (!target.isVisible()) {
      const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const { width, height } = target.getBounds();
      const usableWidth = Math.min(width, workArea.width);
      const usableHeight = Math.min(height, workArea.height);
      target.setBounds({
        width: usableWidth,
        height: usableHeight,
        x: Math.round(workArea.x + (workArea.width - usableWidth) / 2),
        y: Math.round(workArea.y + (workArea.height - usableHeight) / 2),
      });
      target.show();
    }
    target.focus();
  }

  function createWindow(): BrowserWindow {
    ready = false;
    const target = new BrowserWindow({
      width: 560,
      height: 660,
      minWidth: 340,
      minHeight: 340,
      show: false,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      fullscreenable: false,
      icon: path.join(distDir, 'icon.png'),
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: {
        preload: path.join(distDir, 'preload/index.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });
    win = target;
    if (process.platform === 'darwin') {
      target.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    }
    target.webContents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    target.on('close', (event) => {
      event.preventDefault();
      hide();
    });
    target.on('closed', () => {
      win = null;
      ready = false;
    });
    target.once('ready-to-show', () => {
      ready = true;
      if (wanted) focus(target);
    });
    void target.loadURL(`${APP_URL}?view=assistant`).catch(() => {
      wanted = false;
      target.destroy();
      logger.warn('[assistant] 独立窗口加载失败');
    });
    return target;
  }

  async function navigate(input: AssistantNavigation): Promise<void> {
    if (input.action === 'open-file') {
      const vault = activeVault();
      if (!vault || activeVaultId() !== input.vaultId) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '笔记库已切换');
      }
      await vault.resolve(input.relPath);
      if (activeVaultId() !== input.vaultId) {
        throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '笔记库已切换');
      }
    }
    const main = showMain();
    const send = () => main.webContents.send(ASSISTANT_NAVIGATION_CHANNEL, input);
    if (main.webContents.isLoadingMainFrame()) main.webContents.once('did-finish-load', send);
    else send();
    hide();
  }

  const shortcut = createAssistantShortcut(
    path.join(app.getPath('userData'), 'assistant-shortcut.json'),
    globalShortcut,
    toggle,
    !isE2E(),
  );
  if (!isE2E() && shortcut.get().globalShortcut && !shortcut.get().registered) {
    logger.warn('[assistant] 全局快捷键注册失败');
  }

  return {
    handlers: {
      'assistant.getShortcut': (raw: unknown) =>
        handleIpc('assistant.getShortcut', raw, shortcut.get),
      'assistant.setShortcut': (raw: unknown) =>
        handleIpc('assistant.setShortcut', raw, (input) => {
          const prefs = shortcut.update(input);
          win?.webContents.send(ASSISTANT_SHORTCUT_CHANGED_CHANNEL, prefs);
          return prefs;
        }),
      'assistant.window': (raw: unknown) =>
        handleIpc('assistant.window', raw, async (input) => {
          if (input.action === 'show') show();
          else if (input.action === 'hide') hide();
          else if (input.action === 'toggle') toggle();
          else await navigate(input);
          return { done: true as const };
        }),
    },
    isVisible: () => Boolean(win?.isVisible()),
    stop() {
      shortcut.stop();
      win?.destroy();
    },
  };
}
