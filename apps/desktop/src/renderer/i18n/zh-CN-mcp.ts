/** 外部 AI（MCP）设置页文案（MCP-05）。 */
export const mcpMessages = {
  settingsMcp: '外部 AI',
  settingsMcpHint: '让 Claude、Cursor 等工具读取你的笔记。笔记不会上传，外部工具通过本机连接访问。',
  mcpIntro:
    '复制下面的配置到你用的 AI 工具里，它就能搜索和阅读这个笔记库。默认只读，不会改动任何文件。',
  mcpNoVault: '还没有打开笔记库，没有可以分享的内容。请先打开或创建一个笔记库。',
  mcpNoScript: '找不到连接程序（开发模式下没有打包）。请使用安装版，或先运行 pnpm build。',
  mcpWriteTitle: '允许写入',
  mcpWriteLabel: '允许外部工具新建、追加和修改笔记',
  mcpWriteHint:
    '每次修改前会先保存一份历史版本，改动只做精确替换，不会整篇覆盖。你需要在复制出去的配置里看到「读写」才算开启。',
  mcpWriteNeedPro:
    '写入需要 Pro。你可以先勾选，升级后重新复制配置即可生效；现在复制的配置仍是只读。',
  mcpExcludeTitle: '不对外开放的文件夹',
  mcpExcludeHint:
    '这些文件夹里的笔记，外部工具搜索不到也读不了。笔记里写 `mcp: false` 也可以单独隐藏。',
  mcpExcludePlaceholder: '文件夹名，例如 私密',
  mcpExcludeAdd: '添加',
  mcpExcludeRemove: '移除 {name}',
  mcpExcludeInvalid: '文件夹名不能包含逗号或 ..',
  mcpClientTitle: '复制配置',
  mcpClientClaudeCode: 'Claude Code',
  mcpClientClaudeDesktop: 'Claude Desktop',
  mcpClientCursor: 'Cursor',
  mcpClientGeneric: '其它工具',
  mcpCopy: '复制',
  mcpCopied: '已复制',
  mcpCopyFailed: '复制失败，请手动选中文字复制。',
  mcpModeRead: '当前配置：只读',
  mcpModeReadWrite: '当前配置：读写',
  mcpStaleNote:
    '配置是生成时的快照：之后改了设置或授权状态变化，需要重新复制并替换工具里的配置才会生效。',
  mcpSaveFailed: '没有保存成功，请再试一次。',
} as const;
