import {
  AI_ASK_EVENT_CHANNEL,
  ASSISTANT_NAVIGATION_CHANNEL,
  ASSISTANT_SHORTCUT_CHANGED_CHANNEL,
  AssistantNavigationSchema,
  AssistantShortcutSchema,
  CAPTURE_SHOWN_CHANNEL,
  AiAskEventSchema,
  IPC_CHANNELS,
  ZZ_ERROR_CODES,
  type AssistantNavigation,
  type IpcChannel,
  type IpcInput,
  type IpcOutput,
  type IpcResult,
  type ZzBridge,
} from '@zznote/shared';
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

/** 只转发登记过的通道；不暴露 ipcRenderer、shell 或任何原始对象。 */
function invoke<C extends IpcChannel>(
  channel: C,
  input: IpcInput<C>,
): Promise<IpcResult<IpcOutput<C>>> {
  if (!IPC_CHANNELS.includes(channel)) {
    return Promise.resolve({
      ok: false,
      error: {
        code: ZZ_ERROR_CODES.ZZ_CHANNEL_NOT_FOUND,
        message: 'channel is not registered',
      },
    });
  }
  return ipcRenderer.invoke(channel, input) as Promise<IpcResult<IpcOutput<C>>>;
}

// 主窗口可能刚从 Dock 重新打开，先缓存导航直到工作台恢复笔记库。
let pendingNavigation: AssistantNavigation | undefined;
let navigate: ((event: AssistantNavigation) => void) | undefined;
ipcRenderer.on(ASSISTANT_NAVIGATION_CHANNEL, (_event, raw: unknown) => {
  const result = AssistantNavigationSchema.safeParse(raw);
  if (!result.success) return;
  if (navigate) navigate(result.data);
  else pendingNavigation = result.data;
});

const bridge: ZzBridge = {
  assistant: {
    window: (input) => invoke('assistant.window', input),
    getShortcut: (input) => invoke('assistant.getShortcut', input),
    setShortcut: (input) => invoke('assistant.setShortcut', input),
    onShortcutChanged(listener) {
      const handler = (_event: IpcRendererEvent, raw: unknown) => {
        const result = AssistantShortcutSchema.safeParse(raw);
        if (result.success) listener(result.data);
      };
      ipcRenderer.on(ASSISTANT_SHORTCUT_CHANGED_CHANNEL, handler);
      return () => ipcRenderer.removeListener(ASSISTANT_SHORTCUT_CHANGED_CHANNEL, handler);
    },
    onNavigate(listener) {
      navigate = listener;
      if (pendingNavigation) {
        const action = pendingNavigation;
        pendingNavigation = undefined;
        listener(action);
      }
      return () => {
        if (navigate === listener) navigate = undefined;
      };
    },
  },
  app: {
    getInfo: (input) => invoke('app.getInfo', input),
    pickSavePath: (input) => invoke('app.pickSavePath', input),
    echo: (input) => invoke('app.echo', input),
    pickDirectory: (input) => invoke('app.pickDirectory', input),
    openExternal: (input) => invoke('app.openExternal', input),
  },
  vault: {
    list: (input) => invoke('vault.list', input),
    open: (input) => invoke('vault.open', input),
    create: (input) => invoke('vault.create', input),
    close: (input) => invoke('vault.close', input),
    use: (input) => invoke('vault.use', input),
    readFile: (input) => invoke('vault.readFile', input),
    writeFile: (input) => invoke('vault.writeFile', input),
    move: (input) => invoke('vault.move', input),
    deleteFile: (input) => invoke('vault.deleteFile', input),
    listFiles: (input) => invoke('vault.listFiles', input),
    mkdir: (input) => invoke('vault.mkdir', input),
    writeBinary: (input) => invoke('vault.writeBinary', input),
    readDoc: (input) => invoke('vault.readDoc', input),
    readPreview: (input) => invoke('vault.readPreview', input),
    previewRename: (input) => invoke('vault.previewRename', input),
    renameWithRefs: (input) => invoke('vault.renameWithRefs', input),
    revealInFolder: (input) => invoke('vault.revealInFolder', input),
    openExternalFile: (input) => invoke('vault.openExternalFile', input),
  },
  import: {
    list: (input) => invoke('import.list', input),
    scan: (input) => invoke('import.scan', input),
    run: (input) => invoke('import.run', input),
  },
  export: {
    run: (input) => invoke('export.run', input),
    batch: (input) => invoke('export.batch', input),
  },
  template: {
    list: (input) => invoke('template.list', input),
    render: (input) => invoke('template.render', input),
  },
  daily: {
    open: (input) => invoke('daily.open', input),
  },
  capture: {
    append: (input) => invoke('capture.append', input),
    state: (input) => invoke('capture.state', input),
    open: (input) => invoke('capture.open', input),
    hide: (input) => invoke('capture.hide', input),
    getPrefs: (input) => invoke('capture.getPrefs', input),
    setPrefs: (input) => invoke('capture.setPrefs', input),
    onShown: (listener) => {
      const handler = (): void => listener();
      ipcRenderer.on(CAPTURE_SHOWN_CHANNEL, handler);
      return () => ipcRenderer.removeListener(CAPTURE_SHOWN_CHANNEL, handler);
    },
  },
  history: {
    list: (input) => invoke('history.list', input),
    read: (input) => invoke('history.read', input),
    restore: (input) => invoke('history.restore', input),
  },
  account: {
    credits: (input) => invoke('account.credits', input),
    checkIn: (input) => invoke('account.checkIn', input),
    catalog: (input) => invoke('account.catalog', input),
    wallet: (input) => invoke('account.wallet', input),
    ledger: (input) => invoke('account.ledger', input),
    status: (input) => invoke('account.status', input),
    requestCode: (input) => invoke('account.requestCode', input),
    login: (input) => invoke('account.login', input),
    logout: (input) => invoke('account.logout', input),
    refresh: (input) => invoke('account.refresh', input),
    balance: (input) => invoke('account.balance', input),
    createOrder: (input) => invoke('account.createOrder', input),
  },
  mcp: {
    getSettings: (input) => invoke('mcp.getSettings', input),
    saveSettings: (input) => invoke('mcp.saveSettings', input),
    buildConfig: () => invoke('mcp.buildConfig', {}),
  },
  feedback: {
    submit: (input) => invoke('feedback.submit', input),
  },
  legal: {
    links: (input) => invoke('legal.links', input),
  },
  update: {
    status: (input) => invoke('update.status', input),
    check: (input) => invoke('update.check', input),
  },
  telemetry: {
    status: (input) => invoke('telemetry.status', input),
    setEnabled: (input) => invoke('telemetry.setEnabled', input),
    flush: (input) => invoke('telemetry.flush', input),
  },
  index: {
    search: (input) => invoke('index.search', input),
    searchNames: (input) => invoke('index.searchNames', input),
    listPaths: (input) => invoke('index.listPaths', input),
    status: (input) => invoke('index.status', input),
    // ED-05：反链与标签。
    backlinks: (input) => invoke('index.backlinks', input),
    allTags: (input) => invoke('index.allTags', input),
    filesByTag: (input) => invoke('index.filesByTag', input),
    tagsOf: (input) => invoke('index.tagsOf', input),
    related: (input) => invoke('index.related', input),
  },
  // AI-08：问笔记。两档模式由 mode 字段区分，界面不能混淆。
  ai: {
    conversation: {
      list: (input) => invoke('ai.conversation.list', input),
      get: (input) => invoke('ai.conversation.get', input),
      create: (input) => invoke('ai.conversation.create', input),
      rename: (input) => invoke('ai.conversation.rename', input),
      delete: (input) => invoke('ai.conversation.delete', input),
      clear: (input) => invoke('ai.conversation.clear', input),
    },
    ask: (input) => invoke('ai.ask', input),
    applyAgentAction: (input) => invoke('ai.applyAgentAction', input),
    applyAgentBatch: (input) => invoke('ai.applyAgentBatch', input),
    agentDocument: (input) => invoke('ai.agentDocument', input),
    cancelAsk: (input) => invoke('ai.cancelAsk', input),
    onAskProgress: (listener) => {
      const handler = (_event: IpcRendererEvent, raw: unknown): void => {
        // 进来的东西也要校验：宁可丢掉一个畸形事件，也不让界面拿到形状不对的对象。
        const parsed = AiAskEventSchema.safeParse(raw);
        if (parsed.success) listener(parsed.data);
      };
      ipcRenderer.on(AI_ASK_EVENT_CHANNEL, handler);
      return () => ipcRenderer.removeListener(AI_ASK_EVENT_CHANNEL, handler);
    },
    status: (input) => invoke('ai.status', input),
    // AI-09：配置。密钥只从 renderer 进、从不返回。
    getSettings: (input) => invoke('ai.getSettings', input),
    agentWebStatus: (input) => invoke('ai.agentWebStatus', input),
    saveAgentWebKey: (input) => invoke('ai.saveAgentWebKey', input),
    saveProvider: (input) => invoke('ai.saveProvider', input),
    removeProvider: (input) => invoke('ai.removeProvider', input),
    testProvider: (input) => invoke('ai.testProvider', input),
    setRouting: (input) => invoke('ai.setRouting', input),
  },
};

contextBridge.exposeInMainWorld('zz', bridge);
