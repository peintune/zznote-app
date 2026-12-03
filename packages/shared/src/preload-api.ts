import type { AiAskEvent } from './ai-contracts';
import type { AssistantNavigation } from './assistant-window-contracts';
import type { IpcInput, IpcOutput, IpcResult } from './ipc';

/**
 * window.zz 的唯一类型定义。只暴露类型化方法，不暴露 ipcRenderer、
 * shell 或任何原始对象（01-architecture.md 的 IPC 契约）。
 */
export interface ZzBridge {
  assistant: {
    window(input: IpcInput<'assistant.window'>): Promise<IpcResult<IpcOutput<'assistant.window'>>>;
    getShortcut(
      input: IpcInput<'assistant.getShortcut'>,
    ): Promise<IpcResult<IpcOutput<'assistant.getShortcut'>>>;
    setShortcut(
      input: IpcInput<'assistant.setShortcut'>,
    ): Promise<IpcResult<IpcOutput<'assistant.setShortcut'>>>;
    onShortcutChanged(listener: (prefs: IpcOutput<'assistant.getShortcut'>) => void): () => void;
    onNavigate(listener: (event: AssistantNavigation) => void): () => void;
  };
  app: {
    getInfo(input: IpcInput<'app.getInfo'>): Promise<IpcResult<IpcOutput<'app.getInfo'>>>;
    pickSavePath(
      input: IpcInput<'app.pickSavePath'>,
    ): Promise<IpcResult<IpcOutput<'app.pickSavePath'>>>;
    echo(input: IpcInput<'app.echo'>): Promise<IpcResult<IpcOutput<'app.echo'>>>;
    pickDirectory(
      input: IpcInput<'app.pickDirectory'>,
    ): Promise<IpcResult<IpcOutput<'app.pickDirectory'>>>;
    openExternal(
      input: IpcInput<'app.openExternal'>,
    ): Promise<IpcResult<IpcOutput<'app.openExternal'>>>;
  };
  vault: {
    list(input: IpcInput<'vault.list'>): Promise<IpcResult<IpcOutput<'vault.list'>>>;
    open(input: IpcInput<'vault.open'>): Promise<IpcResult<IpcOutput<'vault.open'>>>;
    create(input: IpcInput<'vault.create'>): Promise<IpcResult<IpcOutput<'vault.create'>>>;
    close(input: IpcInput<'vault.close'>): Promise<IpcResult<IpcOutput<'vault.close'>>>;
    use(input: IpcInput<'vault.use'>): Promise<IpcResult<IpcOutput<'vault.use'>>>;
    readFile(input: IpcInput<'vault.readFile'>): Promise<IpcResult<IpcOutput<'vault.readFile'>>>;
    writeFile(input: IpcInput<'vault.writeFile'>): Promise<IpcResult<IpcOutput<'vault.writeFile'>>>;
    move(input: IpcInput<'vault.move'>): Promise<IpcResult<IpcOutput<'vault.move'>>>;
    deleteFile(
      input: IpcInput<'vault.deleteFile'>,
    ): Promise<IpcResult<IpcOutput<'vault.deleteFile'>>>;
    listFiles(input: IpcInput<'vault.listFiles'>): Promise<IpcResult<IpcOutput<'vault.listFiles'>>>;
    mkdir(input: IpcInput<'vault.mkdir'>): Promise<IpcResult<IpcOutput<'vault.mkdir'>>>;
    readDoc(input: IpcInput<'vault.readDoc'>): Promise<IpcResult<IpcOutput<'vault.readDoc'>>>;
    readPreview(
      input: IpcInput<'vault.readPreview'>,
    ): Promise<IpcResult<IpcOutput<'vault.readPreview'>>>;
    writeBinary(
      input: IpcInput<'vault.writeBinary'>,
    ): Promise<IpcResult<IpcOutput<'vault.writeBinary'>>>;
    previewRename(
      input: IpcInput<'vault.previewRename'>,
    ): Promise<IpcResult<IpcOutput<'vault.previewRename'>>>;
    renameWithRefs(
      input: IpcInput<'vault.renameWithRefs'>,
    ): Promise<IpcResult<IpcOutput<'vault.renameWithRefs'>>>;
    // UI-03：交给系统的两个动作，路径仍限笔记库内。
    revealInFolder(
      input: IpcInput<'vault.revealInFolder'>,
    ): Promise<IpcResult<IpcOutput<'vault.revealInFolder'>>>;
    openExternalFile(
      input: IpcInput<'vault.openExternalFile'>,
    ): Promise<IpcResult<IpcOutput<'vault.openExternalFile'>>>;
  };
  import: {
    list(input: IpcInput<'import.list'>): Promise<IpcResult<IpcOutput<'import.list'>>>;
    scan(input: IpcInput<'import.scan'>): Promise<IpcResult<IpcOutput<'import.scan'>>>;
    run(input: IpcInput<'import.run'>): Promise<IpcResult<IpcOutput<'import.run'>>>;
  };
  export: {
    run(input: IpcInput<'export.run'>): Promise<IpcResult<IpcOutput<'export.run'>>>;
    batch(input: IpcInput<'export.batch'>): Promise<IpcResult<IpcOutput<'export.batch'>>>;
  };
  account: {
    credits(input: IpcInput<'account.credits'>): Promise<IpcResult<IpcOutput<'account.credits'>>>;
    checkIn(input: IpcInput<'account.checkIn'>): Promise<IpcResult<IpcOutput<'account.checkIn'>>>;
    catalog(input: IpcInput<'account.catalog'>): Promise<IpcResult<IpcOutput<'account.catalog'>>>;
    wallet(input: IpcInput<'account.wallet'>): Promise<IpcResult<IpcOutput<'account.wallet'>>>;
    ledger(input: IpcInput<'account.ledger'>): Promise<IpcResult<IpcOutput<'account.ledger'>>>;
    status(input: IpcInput<'account.status'>): Promise<IpcResult<IpcOutput<'account.status'>>>;
    requestCode(
      input: IpcInput<'account.requestCode'>,
    ): Promise<IpcResult<IpcOutput<'account.requestCode'>>>;
    login(input: IpcInput<'account.login'>): Promise<IpcResult<IpcOutput<'account.login'>>>;
    logout(input: IpcInput<'account.logout'>): Promise<IpcResult<IpcOutput<'account.logout'>>>;
    refresh(input: IpcInput<'account.refresh'>): Promise<IpcResult<IpcOutput<'account.refresh'>>>;
    balance(input: IpcInput<'account.balance'>): Promise<IpcResult<IpcOutput<'account.balance'>>>;
    createOrder(
      input: IpcInput<'account.createOrder'>,
    ): Promise<IpcResult<IpcOutput<'account.createOrder'>>>;
  };
  mcp: {
    getSettings(
      input: IpcInput<'mcp.getSettings'>,
    ): Promise<IpcResult<IpcOutput<'mcp.getSettings'>>>;
    saveSettings(
      input: IpcInput<'mcp.saveSettings'>,
    ): Promise<IpcResult<IpcOutput<'mcp.saveSettings'>>>;
    buildConfig(): Promise<IpcResult<IpcOutput<'mcp.buildConfig'>>>;
  };
  feedback: {
    submit(input: IpcInput<'feedback.submit'>): Promise<IpcResult<IpcOutput<'feedback.submit'>>>;
  };
  legal: {
    links(input: IpcInput<'legal.links'>): Promise<IpcResult<IpcOutput<'legal.links'>>>;
  };
  update: {
    status(input: IpcInput<'update.status'>): Promise<IpcResult<IpcOutput<'update.status'>>>;
    check(input: IpcInput<'update.check'>): Promise<IpcResult<IpcOutput<'update.check'>>>;
  };
  telemetry: {
    status(input: IpcInput<'telemetry.status'>): Promise<IpcResult<IpcOutput<'telemetry.status'>>>;
    setEnabled(
      input: IpcInput<'telemetry.setEnabled'>,
    ): Promise<IpcResult<IpcOutput<'telemetry.setEnabled'>>>;
    flush(input: IpcInput<'telemetry.flush'>): Promise<IpcResult<IpcOutput<'telemetry.flush'>>>;
  };
  template: {
    list(input: IpcInput<'template.list'>): Promise<IpcResult<IpcOutput<'template.list'>>>;
    render(input: IpcInput<'template.render'>): Promise<IpcResult<IpcOutput<'template.render'>>>;
  };
  daily: {
    open(input: IpcInput<'daily.open'>): Promise<IpcResult<IpcOutput<'daily.open'>>>;
  };
  capture: {
    append(input: IpcInput<'capture.append'>): Promise<IpcResult<IpcOutput<'capture.append'>>>;
    state(input: IpcInput<'capture.state'>): Promise<IpcResult<IpcOutput<'capture.state'>>>;
    open(input: IpcInput<'capture.open'>): Promise<IpcResult<IpcOutput<'capture.open'>>>;
    hide(input: IpcInput<'capture.hide'>): Promise<IpcResult<IpcOutput<'capture.hide'>>>;
    getPrefs(
      input: IpcInput<'capture.getPrefs'>,
    ): Promise<IpcResult<IpcOutput<'capture.getPrefs'>>>;
    setPrefs(
      input: IpcInput<'capture.setPrefs'>,
    ): Promise<IpcResult<IpcOutput<'capture.setPrefs'>>>;
    /** 小窗每次被唤出时通知它：清空输入并聚焦。返回取消订阅函数。 */
    onShown(listener: () => void): () => void;
  };
  history: {
    list(input: IpcInput<'history.list'>): Promise<IpcResult<IpcOutput<'history.list'>>>;
    read(input: IpcInput<'history.read'>): Promise<IpcResult<IpcOutput<'history.read'>>>;
    restore(input: IpcInput<'history.restore'>): Promise<IpcResult<IpcOutput<'history.restore'>>>;
  };
  index: {
    search(input: IpcInput<'index.search'>): Promise<IpcResult<IpcOutput<'index.search'>>>;
    searchNames(
      input: IpcInput<'index.searchNames'>,
    ): Promise<IpcResult<IpcOutput<'index.searchNames'>>>;
    listPaths(input: IpcInput<'index.listPaths'>): Promise<IpcResult<IpcOutput<'index.listPaths'>>>;
    status(input: IpcInput<'index.status'>): Promise<IpcResult<IpcOutput<'index.status'>>>;
    // ED-05：反链与标签。
    backlinks(input: IpcInput<'index.backlinks'>): Promise<IpcResult<IpcOutput<'index.backlinks'>>>;
    allTags(input: IpcInput<'index.allTags'>): Promise<IpcResult<IpcOutput<'index.allTags'>>>;
    filesByTag(
      input: IpcInput<'index.filesByTag'>,
    ): Promise<IpcResult<IpcOutput<'index.filesByTag'>>>;
    tagsOf(input: IpcInput<'index.tagsOf'>): Promise<IpcResult<IpcOutput<'index.tagsOf'>>>;
    related(input: IpcInput<'index.related'>): Promise<IpcResult<IpcOutput<'index.related'>>>;
  };
  /** AI-08：问笔记。 */
  ai: {
    conversation: {
      list(
        input: IpcInput<'ai.conversation.list'>,
      ): Promise<IpcResult<IpcOutput<'ai.conversation.list'>>>;
      get(
        input: IpcInput<'ai.conversation.get'>,
      ): Promise<IpcResult<IpcOutput<'ai.conversation.get'>>>;
      create(
        input: IpcInput<'ai.conversation.create'>,
      ): Promise<IpcResult<IpcOutput<'ai.conversation.create'>>>;
      rename(
        input: IpcInput<'ai.conversation.rename'>,
      ): Promise<IpcResult<IpcOutput<'ai.conversation.rename'>>>;
      delete(
        input: IpcInput<'ai.conversation.delete'>,
      ): Promise<IpcResult<IpcOutput<'ai.conversation.delete'>>>;
      clear(
        input: IpcInput<'ai.conversation.clear'>,
      ): Promise<IpcResult<IpcOutput<'ai.conversation.clear'>>>;
    };
    ask(input: IpcInput<'ai.ask'>): Promise<IpcResult<IpcOutput<'ai.ask'>>>;
    applyAgentAction(
      input: IpcInput<'ai.applyAgentAction'>,
    ): Promise<IpcResult<IpcOutput<'ai.applyAgentAction'>>>;
    applyAgentBatch(
      input: IpcInput<'ai.applyAgentBatch'>,
    ): Promise<IpcResult<IpcOutput<'ai.applyAgentBatch'>>>;
    agentDocument(
      input: IpcInput<'ai.agentDocument'>,
    ): Promise<IpcResult<IpcOutput<'ai.agentDocument'>>>;
    cancelAsk(input: IpcInput<'ai.cancelAsk'>): Promise<IpcResult<IpcOutput<'ai.cancelAsk'>>>;
    /**
     * 订阅问笔记的进度事件（AI-11）：回答文字与阶段切换。返回取消订阅函数。
     *
     * 只能订阅这一个事件，不暴露通用的 `ipcRenderer.on`：渲染进程拿到通用监听能力，
     * 就等于能监听任意主进程推送。
     */
    onAskProgress(listener: (event: AiAskEvent) => void): () => void;
    status(input: IpcInput<'ai.status'>): Promise<IpcResult<IpcOutput<'ai.status'>>>;
    getSettings(input: IpcInput<'ai.getSettings'>): Promise<IpcResult<IpcOutput<'ai.getSettings'>>>;
    agentWebStatus(
      input: IpcInput<'ai.agentWebStatus'>,
    ): Promise<IpcResult<IpcOutput<'ai.agentWebStatus'>>>;
    saveAgentWebKey(
      input: IpcInput<'ai.saveAgentWebKey'>,
    ): Promise<IpcResult<IpcOutput<'ai.saveAgentWebKey'>>>;
    saveProvider(
      input: IpcInput<'ai.saveProvider'>,
    ): Promise<IpcResult<IpcOutput<'ai.saveProvider'>>>;
    removeProvider(
      input: IpcInput<'ai.removeProvider'>,
    ): Promise<IpcResult<IpcOutput<'ai.removeProvider'>>>;
    testProvider(
      input: IpcInput<'ai.testProvider'>,
    ): Promise<IpcResult<IpcOutput<'ai.testProvider'>>>;
    setRouting(input: IpcInput<'ai.setRouting'>): Promise<IpcResult<IpcOutput<'ai.setRouting'>>>;
  };
}
