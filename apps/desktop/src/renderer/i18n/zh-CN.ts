/**
 * 界面文案（AGENTS.md 硬性规则 15：禁止在组件里硬编码字符串）。
 *
 */

import { creditsMessages } from './zh-CN-credits';
import { captureMessages } from './zh-CN-capture';
import { mcpMessages } from './zh-CN-mcp';
import { firstRunMessages } from './zh-CN-firstrun';
import { walletMessages } from './zh-CN-wallet';
import { aiJudgeMessages } from './zh-CN-ai';
import { askProgressMessages } from './zh-CN-ask';
import { conversationMessages } from './zh-CN-conv';
import { workspaceMessages } from './zh-CN-workspace';
import { editorElementMessages } from './zh-CN-editor';

export const zhCN = {
  ...captureMessages,
  ...mcpMessages,
  ...firstRunMessages,
  ...walletMessages,
  ...creditsMessages,
  ...workspaceMessages,
  ...editorElementMessages,
  ...askProgressMessages,
  ...conversationMessages,
  ...aiJudgeMessages,
  appName: '知周AI笔记',
  welcomeTitle: '知周AI笔记',
  welcomeHint: '本地优先的 Markdown 笔记应用',
  statusReady: '安全基线已就绪',
  statusFailure: '初始化失败',
  trayShow: '显示窗口',
  trayQuit: '退出',
  trayTooltip: '知周AI笔记',

  // 布局
  layoutSidebarToggle: '显示/隐藏侧栏',
  layoutSidebarShow: '打开侧栏',
  layoutPanelToggle: '显示/隐藏右侧面板',
  layoutSettings: '设置',
  layoutBack: '返回',

  // 笔记库
  vaultSection: '笔记库',
  vaultEmpty: '还没有打开任何笔记库',
  vaultOpen: '打开文件夹…',
  vaultCreate: '新建笔记库…',
  vaultSwitch: '切换笔记库',
  vaultCurrent: '当前笔记库',
  vaultClose: '关闭笔记库',
  vaultLoading: '正在加载…',
  search: '搜索文件…',

  // 文件树（UI-02）
  treeNewNote: '新建笔记',
  treeNewFolder: '新建文件夹',
  treeRename: '重命名',
  treeMoveToTrash: '移动到回收站',
  treeOpenExternal: '用系统应用打开',
  treeRevealInFolder: '显示所在目录',
  vaultFileCount: '共 {count} 个文件',

  // AI 设置（AI-09）
  settingsAi: 'AI 服务',
  aiIntro: '选择内置 AI 或配置自己的模型。内置 AI 需要邮箱登录，并使用积分生成带出处的回答。',
  aiNoSecureStorage: '系统安全存储不可用，密钥只能保存在本次运行的内存里，重启后需要重新输入。',
  aiEmpty: '还没有配置自备服务，邮箱登录后可直接使用内置 AI。',
  aiLabel: '名称',
  aiLabelHint: '给自己看的名字，比如 DeepSeek',
  aiEndpoint: '接口地址',
  aiEndpointHint:
    '填基础地址即可（如 https://api.deepseek.com），会自动补 /v1/chat/completions。只允许 https，本机地址可用 http。',
  aiModel: '模型',
  aiKey: 'API 密钥',
  aiKeyHint: '粘贴密钥',
  aiKeyKeep: '留空则不修改已保存的密钥',
  aiKeyNeverShown: '密钥加密后存在本机，界面不会再显示它。',
  aiKeySaved: '密钥已保存',
  aiKeyMissing: '还没有密钥',
  aiSessionOnly: '只在本次运行保存（不写盘）',
  aiTimeout: '超时（秒）',
  aiSave: '保存',
  aiSaving: '保存中',
  aiCancel: '取消',
  aiSaved: '已保存。',
  aiAdd: '添加服务',
  aiEdit: '编辑',
  aiRemove: '删除',
  aiAdvancedShow: '高级：按用途分配模型',
  aiAdvancedHide: '收起高级设置',
  aiAdvancedHint: '判定与整理用的模型可以比对话用的便宜。留空表示跟随对话。',
  aiPurposeFollowChat: '跟随对话',
  aiPurpose_judge: '证据判定',
  aiPurpose_complete: '补全',
  aiPurpose_organize: '整理',

  // 问笔记（AI-08）
  askTitle: '问笔记',
  askTitleSearchOnly: '在笔记里查找',
  askClose: '关闭',
  askPlaceholder: '问点什么，比如「上次那个方案是怎么定的」',
  askSubmit: '提问',
  askSearchingHint: '正在检索…',
  askIdle: '按 Enter 提问。回答会标注出处，点编号可跳到对应笔记。',
  askIdleSearchOnly: '按 Enter 检索。会列出包含相关内容的段落，点标题可跳到那篇笔记。',
  askNoAiHint:
    '邮箱登录后可使用内置 AI 获得带出处的回答，也可配置自己的大模型。当前可以先检索笔记。',
  askSearchOnlyHint: '找到 {count} 段相关内容。这不是 AI 回答，是原文片段。',
  askNoEvidence: '笔记里没有找到相关内容。换个说法试试，或者先写下相关笔记。',
  askDegraded: '本次为快速检索（判定模型不可用），结果可能不完整。',
  askTrace: '检索过程',
  askTraceHop: '第 {hop} 跳：{terms}',
  askTraceCount: '候选 {candidates} · 新增 {added}',
  askShortcut: '问笔记',

  // 相关笔记（AI-07）
  panelRelated: '相关',
  relatedHint: '由索引自动算出，不改动笔记内容',
  relatedLoading: '正在查找相关内容…',
  relatedEmpty: '还没有找到相关笔记。多写几篇，或给笔记加上标签。',

  // 未保存拦截（UI-07）
  unsavedCloseTitle: '这篇笔记还有未保存的改动',
  unsavedSwitchTitle: '切换前要先处理未保存的改动',
  unsavedBody: '有未保存的改动。要保存后再继续吗？',
  unsavedSave: '保存并继续',
  unsavedDiscard: '不保存',
  unsavedCancel: '取消',

  // 侧栏底部（UI-03）
  sidebarOpenFolder: '打开其它目录…',
  sidebarOpenList: '已打开的目录',
  sidebarShowCurrent: '显示当前目录',
  sidebarCopyPath: '复制目录路径',
  sidebarPathCopied: '已复制路径',
  sidebarCollapse: '收起侧栏',
  sidebarMore: '更多',
  sidebarResize: '拖动调整宽度（双击恢复默认）',
  sidebarNoVaultHint: '打开一个目录作为笔记库',
  sidebarSettings: '设置',

  // 标签页
  tabClose: '关闭',
  tabCloseOthers: '关闭其它标签',
  tabEmpty: '没有打开的笔记',
  tabUntitled: '未命名',

  // 欢迎页
  welcomeCreateNote: '新建笔记',
  welcomeOpenVault: '打开笔记库',
  welcomeRecent: '最近打开',
  welcomeRecentEmpty: '还没有最近打开的笔记',
  welcomeTips: '提示',
  welcomeTip1: 'Markdown 文件就是笔记，随时可以用其它编辑器打开',
  welcomeTip2: 'Cmd+P 快速打开，Cmd+Shift+F 全文搜索',
  welcomeTip3: '打开一个文件夹即可开始，数据始终在本地',

  // 设置
  settingsTitle: '设置',
  settingsGeneral: '通用',
  settingsAppearance: '外观',
  settingsEditor: '编辑器',
  settingsIndex: '索引',
  settingsAbout: '关于',
  settingsTheme: '主题',
  settingsThemeLight: '浅色',
  settingsThemeDark: '深色',
  settingsThemeSystem: '跟随系统',
  settingsLanguage: '界面语言',
  settingsLanguageZhCN: '简体中文',
  settingsSidebarWidth: '侧栏宽度',
  settingsRightPanel: '显示笔记详情',
  settingsAppVersion: '版本',
  settingsElectronVersion: 'Electron',
  settingsNodeVersion: 'Node',
  settingsDataLocation: '数据位置',
  settingsLocalFirst: '所有笔记都以纯文本 Markdown 保存在你的电脑上。',

  // 右侧面板
  panelOutline: '大纲',
  panelProps: '属性',
  panelBacklinks: '引用',
  panelTags: '标签',
  panelOutlineEmpty: '当前笔记没有标题',
  panelPropsEmpty: '暂无属性',
  panelBacklinksEmpty: '还没有笔记链接到这里',
  panelBacklinksLinked: '已链接',
  panelBacklinksMentioned: '提到了但没链接',
  panelTagsEmpty: '这个笔记库还没有标签',
  panelTagsLoading: '正在读取标签…',
  panelPropsEdit: '编辑',
  panelPropsAdd: '添加属性',
  panelPropsKey: '字段名',
  panelPropsValue: '值',
  panelPropsSave: '保存',
  panelPropsCancel: '取消',
  panelPropsProtected: '自动字段，不可在此修改',

  sidebarDaily: '今日日记',
  sidebarCapture: '快速记录',
  sidebarHistory: '历史版本',

  // Pro 引导（PLT-03）
  proGateTitle: '「{feature}」需要 Pro',
  proGateHint: '一次买断，后续升级免费。',
  proGateUpgrade: '了解 Pro',
  settingsAccount: '账号',
  accountSignedOut: '未登录',
  accountEmail: '邮箱',
  accountCode: '验证码',
  accountSendCode: '发送验证码',
  accountCodeSent: '验证码已发送，请查收邮箱',
  accountLogin: '登录',
  accountLogout: '退出登录',
  accountRestore: '恢复购买',
  accountRestoreHint: '换机或重装后用它找回 Pro。需要联网。',
  accountPro: 'Pro（已激活）',
  accountFree: '免费版',
  accountBuy: '购买 Pro ¥59',
  accountBalance: 'AI 余额',
  accountUnavailable: '无法读取本机设备标识，暂不能购买或恢复 Pro。免费功能仍可使用。',
  feedbackTitle: '反馈',
  feedbackBug: '问题',
  feedbackFeature: '建议',
  feedbackPraise: '称赞',
  feedbackOther: '其他',
  feedbackPlaceholder: '遇到什么问题，或希望有什么功能？（不含笔记内容）',
  feedbackEmailPlaceholder: '邮箱（可选，方便我们回复）',
  feedbackIncludeDiagnostics: '附带应用版本与系统信息',
  feedbackSubmit: '提交',
  feedbackSending: '提交中…',
  feedbackSent: '已收到，谢谢！',
  feedbackFailed: '提交失败，请稍后重试',
  legalTitle: '关于与条款',
  legalPrivacy: '隐私政策',
  legalTerms: '用户协议',
  legalRefund: '退款说明',
  legalHome: '官网',
  updateTitle: '更新',
  updateCheck: '检查更新',
  updateChecking: '正在检查…',
  updateLatest: '已是最新版本',
  updateAvailable: '有新版本 {version}',
  updateDownload: '前往下载',
  updateFailed: '暂时无法检查更新',
  updateNever: '尚未检查',
  settingsTelemetry: '隐私',
  telemetryEnabled: '发送匿名使用统计',
  telemetryHint: '只记录功能使用次数与耗时，不记录任何笔记内容、标题或搜索词。',
  telemetryQueued: '待发送 {count} 条',

  exportPickDir: '选择导出目录',
  exportBatchDone: '已导出 {ok} 个文件，{failed} 个失败',

  // 历史版本（ED-06）
  historyTitle: '历史版本',
  historyClose: '关闭',
  historyEmpty: '这篇笔记还没有历史版本',
  historyPickOne: '选择左边的一个版本查看内容',
  historyRestore: '恢复这个版本',
  historyKeepHint: '免费版保留最近 3 份；恢复前会把当前内容也存一份',

  // 快速记录（ED-06）

  // 编辑器区
  editorLoading: '正在读取笔记…',
  editorEmptyTitle: '选择一篇笔记开始',
  editorEmptyHint: '从左侧文件树选择，或新建一篇',
  editorUntitled: '未命名笔记',
  editorSaved: '已保存',
  editorUnsaved: '未保存',
  editorSaving: '保存中…',
  editorReadOnly: '只读',
  editorSave: '保存',

  // 查找替换（ED-02）
  findPlaceholder: '查找',
  findReplacePlaceholder: '替换为',
  findReplaceToggle: '展开替换',
  findReplaceOne: '替换',
  findReplaceAll: '全部替换',
  findNext: '下一个',
  findPrev: '上一个',
  findCaseSensitive: '区分大小写',
  findRegex: '使用正则',
  findNoMatch: '无匹配',
  findInvalidRegex: '正则有误',
  findCount: '{current}/{total}',

  // 快速搜索（RET-01）
  searchFilesPlaceholder: '按文件名搜索…',
  searchFullPlaceholder: '全文搜索…',
  searchModeFiles: '文件名',
  searchModeFull: '全文',
  searchNoMatch: '未找到匹配',
  searchHitCount: '{count} 处命中',
  searchHintMove: '选择',
  searchHintOpen: '打开',
  searchHintSwitch: '切换模式',

  // 重命名引用确认（CORE-02）
  renameRefsTitle: '更新引用',
  renameRefsSummary: '「{from}」改名为「{to}」，会影响 {files} 个文件里的 {count} 处引用。',
  renameRefsFileCount: '{count} 处',
  renameRefsLine: '第 {line} 行',
  renameRefsConfirm: '更新并改名',

  // 查看器（PV-01）
  viewerType: '类型',
  viewerSize: '大小',
  viewerModified: '修改时间',
  viewerFallbackHint:
    '这类文件暂不支持在应用内预览。后续版本会加入 PDF、Word、Excel、PPT 的查看器。',
  viewerTooLarge: '文件较大（{size}），打开可能较慢。',
  viewerPreview: '预览',
  viewerSource: '源码',
  htmlBlockedRemote: '已阻止 {count} 项远程内容',
  htmlAllowRemote: '加载',
  htmlBlockRemote: '再次拦截',
  htmlRemoteAllowed: '已放行远程内容（仅本次）',
  htmlSandboxed: '沙箱预览 · 脚本已禁用',
  viewerOpenAnyway: '仍然打开',

  // 导入向导（IMP-01）
  importTitle: '导入',
  importPickSource: '选择要导入的文件夹',
  importStepSource: '选择来源',
  importStepTarget: '选择目标',
  importStepPreview: '预览',
  importStepRun: '执行',
  importStepReport: '报告',
  importSourceDir: '源文件夹',
  importSourceEmpty: '还没有选择文件夹',
  importTargetDir: '目标目录（相对笔记库根）',
  importConflict: '重名时',
  importConflictSkip: '跳过',
  importConflictRename: '重命名',
  importConflictOverwrite: '覆盖',
  importNotes: '{count} 篇笔记',
  importAttachments: '{count} 个附件',
  importConflicts: '{count} 处重名',
  importWarnings: '{count} 条警告',
  importItems: '将导入 {count} 个文件',
  importRun: '开始导入',
  importRunning: '正在导入…',
  importDone: '导入完成',
  importCancelled: '导入已取消',
  importResultOk: '成功 {ok}',
  importResultSkipped: '跳过 {skipped}',
  importResultFailed: '失败 {failed}',
  importExportReport: '导出报告',
  importNext: '下一步',
  importBack: '上一步',
  importClose: '完成',

  // 导出（EXP-01）
  exportTitle: '导出',
  exportMulti: '{count} 篇笔记',
  exportConvertLinks: '把 [[双链]] 转成标准 Markdown 链接',
  exportInlineImages: '把图片内联进 HTML（单文件便于分享）',
  exportDirtyWarning: '有未保存的改动。导出的是磁盘上的内容，建议先保存。',
  exportSaveTitle: '导出到',
  exportRun: '导出',
  exportRunning: '正在导出…',
  exportDone: '已导出 {name}（{size}）',

  // 文档查看器（PV-03）
  pdfHint: '由 Chromium 内置查看器渲染 · 支持搜索与文字选择',
  xlsxEmpty: '这个工作表没有内容',
  xlsxTruncated: '仅显示前 {limit} 行',
  pptxHint: '共 {count} 页 · 只展示文字，版式请用系统应用打开',
  pptxSlideEmpty: '（这页没有文字）',
  docParseFailed: '无法解析这个文档：{reason}',

  // 通用
  commonConfirm: '确定',
  commonCancel: '取消',
  commonClose: '关闭',
  commonRetry: '重试',
  commonError: '出错了',
} as const;

export type MessageKey = keyof typeof zhCN;

/**
 * 极简 i18n：只做 `{name}` 占位替换。
 *
 * 不做复数、不做 RTL、不做懒加载——笔记应用的界面语言只有中文，
 * 真要多语言时替换这个模块即可，不把复杂度提前引入。
 */
export function createTranslator(messages: Record<string, string> = zhCN) {
  return (key: MessageKey, vars?: Record<string, string | number>): string => {
    const template = messages[key] ?? key;
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in vars ? String(vars[name]) : match,
    );
  };
}

export const t = createTranslator();
