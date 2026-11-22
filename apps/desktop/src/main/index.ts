import { platformConfig } from './platform-config';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { app, type BrowserWindow, type Tray } from 'electron';

import { startIndexService, stopIndexService } from './index-service';
import { exportHandlers } from './export-ipc';
import { importHandlers } from './import-ipc';
import { ensureBuiltinImporters } from './import-service';
import { indexHandlers } from './index-ipc';
import { captureHandlers } from './capture-ipc';
import { captureService, startCaptureService } from './capture-service';
import { mcpHandlers } from './mcp-ipc';
import { notesHandlers } from './notes-ipc';
import { registerIpc } from './ipc';
import { configureLogger, logger } from './logger';
import { configurePaths, isE2E } from './paths';
import { registerFileProtocol, registerSchemes } from './protocol';
import { startAccountService } from './account-init';
import { startUpdateService, updateService } from './update-service';
import { updateHandlers } from './update-ipc';
import { legalHandlers } from './legal-ipc';
import { feedbackHandlers } from './feedback-ipc';
import { accountHandlers } from './account-ipc';
import { aiConfigHandlers } from './ai-config-ipc';
import { aiHandlers } from './ai-ipc';
import { conversationHandlers } from './conversation-ipc';
import { initConversationService, closeConversationService } from './conversation-service';
import { initAiService } from './ai-service';
import { systemSafeStorage } from './safe-storage';
import { createTelemetry, coldStartMs } from './telemetry-service';
import { setTelemetryPersistence, telemetryHandlers } from './telemetry-ipc';
import { installTelemetry, telemetryHandle } from './telemetry-state';
import { createTray } from './tray';
import { activeVaultRoot, initVaultService } from './vault-service';
import { vaultHandlers } from './vault-ipc';
import { createMainWindow } from './window';

// 自定义协议注册与 userData 覆盖必须在 app ready 之前完成。
registerSchemes();
configurePaths();

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let distDir = '';

/**
 * 读取遥测开关偏好（PLT-05）。
 *
 * 单独一个文件而不是混在设置里：它只有一个布尔值，且**必须在遥测创建前**读到。
 * 读不到（首次运行）就返回 false——默认关闭。
 */
function telemetryPrefPath(): string {
  return path.join(app.getPath('userData'), 'telemetry-enabled.json');
}

function readTelemetryPreference(): boolean {
  try {
    const raw = JSON.parse(readFileSync(telemetryPrefPath(), 'utf8')) as { enabled?: unknown };
    return raw.enabled === true;
  } catch {
    // 读不到（首次运行）就是关闭：手册要求默认关闭。
    return false;
  }
}

/**
 * 持久化开关。
 *
 * 必须落盘：用户开启后重启又变回关闭，会让人觉得「开关没用」。
 * 关闭时也写 `false` 而不是删文件——保持「文件存在即表示用户做过选择」。
 */
export function writeTelemetryPreference(enabled: boolean): void {
  try {
    writeFileSync(telemetryPrefPath(), JSON.stringify({ enabled }), { mode: 0o600 });
  } catch {
    // 写不进去不影响主流程（下次启动会回到默认关闭）。
  }
}

function showOrCreate(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else {
    mainWindow = createMainWindow(distDir);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showOrCreate);

  void app.whenReady().then(async () => {
    configureLogger();
    await initVaultService();
    initConversationService(app.getPath('userData'));
    distDir = path.resolve(__dirname, '..');
    registerFileProtocol(path.join(distDir, 'renderer'));
    ensureBuiltinImporters();

    // PLT-05：遥测默认关闭。读取上次的开关状态（存 userData），
    // 用户开启后才开始记录与排队。
    installTelemetry(
      createTelemetry({
        userDataDir: app.getPath('userData'),
        appVersion: app.getVersion(),
        initialEnabled: readTelemetryPreference(),
        platformConfig: platformConfig(),
        osVersion: process.getSystemVersion(),
      }),
    );
    // 开关变更要落盘，否则重启后用户的选择会丢失。
    setTelemetryPersistence(writeTelemetryPreference);

    /*
      AI-08：AI 配置与密钥。**只读配置文件，不联网**。
      safeStorage 适配见 `account-init.ts`（同一套判断：Linux 的 basic_text
      等于明文，必须当作不可用）。
    */
    await initAiService(app.getPath('userData'), systemSafeStorage()).catch((error: unknown) => {
      logger.warn('[ai] 初始化失败', error);
    });

    // PLT-03：账号与 Pro 授权。初始化**不联网**（离线优先），
    // 有本地授权时立刻是 Pro；联网同步只在登录/手动恢复时发生。
    void startAccountService()
      .init()
      .catch((error: unknown) => {
        logger.warn('[account] 初始化失败', error);
      });
    // `app_start` 必须在安装后立刻打：这是「冷启动耗时」的唯一来源。
    telemetryHandle()?.track('app_start', { cold_start_ms: coldStartMs() });

    // REL-02：启动 30 秒后首次检查更新，之后每 6 小时一次（失败静默）。
    startUpdateService();

    registerIpc({
      ...vaultHandlers,
      ...indexHandlers,
      ...importHandlers,
      ...exportHandlers,
      ...notesHandlers,
      ...captureHandlers,
      ...mcpHandlers,
      ...telemetryHandlers,
      ...accountHandlers,
      ...updateHandlers,
      ...legalHandlers,
      ...feedbackHandlers,
      ...aiHandlers,
      ...conversationHandlers,
      ...aiConfigHandlers,
    });
    const root = activeVaultRoot();
    if (root) void startIndexService(root);

    mainWindow = createMainWindow(distDir);
    mainWindow.on('closed', () => {
      mainWindow = null;
      // 隐藏的快速记录小窗不会触发 `window-all-closed`（它只是隐藏，没有关闭），
      // 所以非 macOS 上主窗口一关，应用就要自己退出，否则会留下一个没有任何可见窗口的进程。
      // macOS 的惯例是关窗口不退出，保持不变。
      if (process.platform !== 'darwin') app.quit();
    });
    // ED-08：全局快速记录（`Alt+Space` 小窗）。小窗常驻隐藏，快捷键可在设置里关闭。
    startCaptureService(distDir);
    // E2E 跑在无菜单栏的环境里，跳过托盘；其余行为不变。
    if (!isE2E()) tray = createTray(() => mainWindow);
    logger.info('[app] 主窗口已创建');
  });

  app.on('activate', () => {
    // 不能数 `getAllWindows()`：隐藏的快速记录小窗也算，主窗口关掉后点 Dock 图标就不会重建。
    if (!mainWindow || mainWindow.isDestroyed()) showOrCreate();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    closeConversationService();
    captureService()?.stop();
    tray?.destroy();
    tray = null;
    void stopIndexService();
    // 退出前尽力上报最后一批（不阻塞退出）。
    telemetryHandle()?.telemetry.close();
    updateService()?.stop();
  });
}
