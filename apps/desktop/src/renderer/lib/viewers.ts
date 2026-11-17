/**
 * 查看器注册表（PV-01）。
 *
 * 手册 05 的原则：每种类型都有一个「查看器」，统一接口
 * `registerViewer({ kinds, extensions, component, canEdit, extractText })`，
 * 不认识的类型用兜底查看器。
 *
 * 这里只做**分派**，不含任何渲染逻辑：给定一个路径，返回「用哪个查看器、能不能编辑」。
 * 好处是可以在 Node 里单测（不需要 Vue 组件），也让 UI 层的 if-else 链消失。
 */

/** 查看器能处理的类型（手册 05 的支持矩阵）。 */
export type ViewKind =
  | 'markdown'
  | 'text'
  | 'code'
  | 'csv'
  | 'html'
  | 'image'
  | 'audio'
  | 'video'
  | 'pdf'
  | 'office'
  | 'fallback';

/** 一个查看器的能力声明。 */
export interface ViewerDescriptor {
  kind: ViewKind;
  /** 显示名，用于查看器自身或「信息卡」。 */
  label: string;
  /** 归属的扩展名（小写，含点）。 */
  extensions: readonly string[];
  /** 是否支持直接编辑。 */
  canEdit: boolean;
  /** 是否能抽取文本进索引（手册 03）。PV-01 只声明能力，抽取实现由 PV-03 补。 */
  extractText: boolean;
  /** 超过这个字节数先提示再打开；`undefined` 表示不限。 */
  sizeLimit?: number;
}

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico'];
const AUDIO_EXT = ['.mp3', '.m4a', '.wav', '.ogg', '.flac'];
const VIDEO_EXT = ['.mp4', '.webm', '.mov'];
const CODE_EXT = [
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.swift',
  '.sh',
  '.bash',
  '.zsh',
  '.json',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.xml',
  '.sql',
  '.css',
  '.scss',
  '.less',
  '.vue',
  '.svelte',
  '.dockerfile',
  '.gitignore',
  '.env',
  '.lock',
];

/** 全部注册的查看器，顺序即优先级（先命中先用）。 */
export const VIEWERS: readonly ViewerDescriptor[] = [
  {
    kind: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown', '.mdx'],
    canEdit: true,
    extractText: true,
  },
  {
    kind: 'text',
    label: '纯文本',
    extensions: ['.txt', '.log'],
    canEdit: true,
    extractText: true,
    // 手册 05：大文件超过 50MB 先提示。
    sizeLimit: 50 * 1024 * 1024,
  },
  {
    kind: 'code',
    label: '代码',
    extensions: CODE_EXT,
    canEdit: true,
    extractText: true,
    sizeLimit: 50 * 1024 * 1024,
  },
  {
    kind: 'csv',
    label: '表格',
    extensions: ['.csv', '.tsv'],
    canEdit: true,
    extractText: true,
    sizeLimit: 50 * 1024 * 1024,
  },
  {
    kind: 'html',
    label: 'HTML',
    // PV-02 才做安全预览；PV-01 先按源码展示。
    extensions: ['.html', '.htm'],
    canEdit: true,
    extractText: true,
  },
  {
    kind: 'image',
    label: '图片',
    extensions: IMAGE_EXT,
    canEdit: false,
    extractText: false,
  },
  {
    kind: 'audio',
    label: '音频',
    extensions: AUDIO_EXT,
    canEdit: false,
    extractText: false,
  },
  {
    kind: 'video',
    label: '视频',
    extensions: VIDEO_EXT,
    canEdit: false,
    extractText: false,
  },
  {
    kind: 'pdf',
    label: 'PDF',
    extensions: ['.pdf'],
    canEdit: false,
    // PV-03 接入 pdfjs 后开启。
    extractText: false,
  },
  {
    kind: 'office',
    label: 'Office 文档',
    extensions: ['.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt'],
    canEdit: false,
    extractText: false,
  },
];

/** 兜底查看器：不认识的类型。 */
export const FALLBACK_VIEWER: ViewerDescriptor = {
  kind: 'fallback',
  label: '文件',
  extensions: [],
  canEdit: false,
  extractText: false,
};

/** 取小写扩展名（含点）；没有扩展名返回空串。 */
export function extensionOf(relPath: string): string {
  const base = relPath.split('/').pop() ?? relPath;
  const index = base.lastIndexOf('.');
  // 点开头的隐藏文件（`.gitignore`）没有扩展名。
  if (index <= 0) return '';
  return base.slice(index).toLowerCase();
}

/** 按路径找查看器；找不到返回兜底。 */
export function resolveViewer(relPath: string): ViewerDescriptor {
  const ext = extensionOf(relPath);
  if (!ext) return FALLBACK_VIEWER;

  return VIEWERS.find((viewer) => viewer.extensions.includes(ext)) ?? FALLBACK_VIEWER;
}

/** 该文件是否可以在应用内直接编辑（决定是否进编辑器还是看查看器）。 */
export function isEditable(relPath: string): boolean {
  return resolveViewer(relPath).canEdit;
}

/** 文件是否超过查看器的尺寸上限。 */
export function exceedsLimit(relPath: string, size: number): boolean {
  const viewer = resolveViewer(relPath);
  if (viewer.sizeLimit === undefined) return false;
  return size > viewer.sizeLimit;
}

/** 人类可读的体积，用于信息卡。 */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // 字节数不带小数，其余保留一位。
  return unit === 0 ? `${value} ${units[unit]}` : `${value.toFixed(1)} ${units[unit]}`;
}
