/**
 * 文件类型 → 图标 + 颜色（UI-04）。
 *
 * 用户反馈「不同类型的文件需要不同颜色的不同 icon」。之前的树只分
 * 「目录 / 笔记」两种，`a.png`、`a.ts`、`a.pdf` 长得一模一样。
 *
 * 设计约束：
 * - **颜色是辅助，形状才是主信息**——色弱用户看不出色差也要能分辨，
 *   所以每种类型都有独立的图标轮廓，颜色只是加速识别；
 * - 颜色取自 token（`--zz-file-*`），深浅主题各一套，不在组件里写死色值；
 * - 这个文件是纯函数，不 import Vue，可以直接单测（含路径与大小写边界）。
 */

/** 文件类型的语义分组：决定图标形状 + 颜色。 */
export type FileKind =
  | 'markdown'
  | 'text'
  | 'code'
  | 'sheet'
  | 'pdf'
  | 'doc'
  | 'slide'
  | 'image'
  | 'audio'
  | 'video'
  | 'archive'
  | 'plain';

export interface FileVisual {
  kind: FileKind;
  /** `ZzIcon` 的 name。 */
  icon: string;
  /** CSS 变量名（不含 `var()`），由样式表定义深浅两套。 */
  colorVar: string;
}

const VISUALS: Record<FileKind, FileVisual> = {
  markdown: { kind: 'markdown', icon: 'note', colorVar: '--zz-file-markdown' },
  text: { kind: 'text', icon: 'outline', colorVar: '--zz-file-text' },
  code: { kind: 'code', icon: 'file-code', colorVar: '--zz-file-code' },
  sheet: { kind: 'sheet', icon: 'file-sheet', colorVar: '--zz-file-sheet' },
  pdf: { kind: 'pdf', icon: 'file-pdf', colorVar: '--zz-file-pdf' },
  doc: { kind: 'doc', icon: 'file-doc', colorVar: '--zz-file-doc' },
  slide: { kind: 'slide', icon: 'file-slide', colorVar: '--zz-file-slide' },
  image: { kind: 'image', icon: 'file-image', colorVar: '--zz-file-image' },
  audio: { kind: 'audio', icon: 'file-audio', colorVar: '--zz-file-audio' },
  video: { kind: 'video', icon: 'file-video', colorVar: '--zz-file-video' },
  archive: { kind: 'archive', icon: 'file-zip', colorVar: '--zz-file-archive' },
  plain: { kind: 'plain', icon: 'file-plain', colorVar: '--zz-file-plain' },
};

/** 扩展名 → 类型。只列常用项，没列到的落到 `plain`。 */
const EXT_KIND: Record<string, FileKind> = {
  // Markdown 家族单独一组：它是这个应用的主角，用品牌色
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mdx': 'markdown',

  '.txt': 'text',
  '.log': 'text',
  '.rtf': 'text',

  // 代码
  '.js': 'code',
  '.mjs': 'code',
  '.cjs': 'code',
  '.ts': 'code',
  '.tsx': 'code',
  '.jsx': 'code',
  '.py': 'code',
  '.go': 'code',
  '.rs': 'code',
  '.java': 'code',
  '.kt': 'code',
  '.c': 'code',
  '.h': 'code',
  '.cpp': 'code',
  '.hpp': 'code',
  '.cs': 'code',
  '.rb': 'code',
  '.php': 'code',
  '.swift': 'code',
  '.sh': 'code',
  '.bash': 'code',
  '.zsh': 'code',
  '.json': 'code',
  '.jsonc': 'code',
  '.yaml': 'code',
  '.yml': 'code',
  '.toml': 'code',
  '.ini': 'code',
  '.xml': 'code',
  '.sql': 'code',
  '.css': 'code',
  '.scss': 'code',
  '.less': 'code',
  '.vue': 'code',
  '.svelte': 'code',
  '.html': 'code',
  '.htm': 'code',

  // 表格
  '.csv': 'sheet',
  '.tsv': 'sheet',
  '.xls': 'sheet',
  '.xlsx': 'sheet',
  '.numbers': 'sheet',

  '.pdf': 'pdf',

  '.doc': 'doc',
  '.docx': 'doc',
  '.pages': 'doc',

  '.ppt': 'slide',
  '.pptx': 'slide',
  '.key': 'slide',

  // 图片
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.svg': 'image',
  '.avif': 'image',
  '.bmp': 'image',
  '.ico': 'image',
  '.heic': 'image',

  // 音视频
  '.mp3': 'audio',
  '.m4a': 'audio',
  '.wav': 'audio',
  '.ogg': 'audio',
  '.flac': 'audio',
  '.aac': 'audio',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.mkv': 'video',
  '.avi': 'video',

  // 压缩包
  '.zip': 'archive',
  '.tar': 'archive',
  '.gz': 'archive',
  '.tgz': 'archive',
  '.rar': 'archive',
  '.7z': 'archive',
  '.bz2': 'archive',
  '.xz': 'archive',
};

/** 取小写扩展名（含点）；点开头的隐藏文件（`.gitignore`）返回空串。 */
export function extensionOf(nameOrPath: string): string {
  const base = nameOrPath.split('/').pop() ?? nameOrPath;
  const index = base.lastIndexOf('.');
  if (index <= 0) return '';
  return base.slice(index).toLowerCase();
}

/** 文件名 → 视觉描述。目录由调用方单独处理（不用这个函数）。 */
export function fileVisual(nameOrPath: string): FileVisual {
  const ext = extensionOf(nameOrPath);
  return VISUALS[EXT_KIND[ext] ?? 'plain'] ?? VISUALS.plain;
}

/** 供测试与其他模块读取的映射表（只读）。 */
export const FILE_KIND_BY_EXT: Readonly<Record<string, FileKind>> = EXT_KIND;
