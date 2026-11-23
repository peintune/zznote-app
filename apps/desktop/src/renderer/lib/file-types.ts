/**
 * 文件类型 → 图标 + 颜色（UI-04）。
 *
 * 内容类型提供默认图标。特定软件的格式可按扩展名覆盖图标，保留内容类型。
 * 颜色使用主题 token，字母或形状也能区分文件。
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

const VISUALS = {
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
  word: { kind: 'doc', icon: 'file-word', colorVar: '--zz-file-word' },
  excel: { kind: 'sheet', icon: 'file-excel', colorVar: '--zz-file-excel' },
  powerpoint: { kind: 'slide', icon: 'file-powerpoint', colorVar: '--zz-file-powerpoint' },
  pages: { kind: 'doc', icon: 'file-pages', colorVar: '--zz-file-slide' },
  numbers: { kind: 'sheet', icon: 'file-numbers', colorVar: '--zz-file-sheet' },
  keynote: { kind: 'slide', icon: 'file-keynote', colorVar: '--zz-file-doc' },
} satisfies Record<string, FileVisual>;

/** 扩展名 → 类型。只列常用项，没列到的落到 `plain`。 */
const EXT_VISUAL: Readonly<Record<string, keyof typeof VISUALS>> = {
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
  '.xls': 'excel',
  '.xlsx': 'excel',
  '.xlsm': 'excel',
  '.xlsb': 'excel',
  '.xlt': 'excel',
  '.xltx': 'excel',
  '.xltm': 'excel',
  '.ods': 'sheet',
  '.numbers': 'numbers',

  '.pdf': 'pdf',

  '.doc': 'word',
  '.docx': 'word',
  '.docm': 'word',
  '.dot': 'word',
  '.dotx': 'word',
  '.dotm': 'word',
  '.odt': 'doc',
  '.pages': 'pages',

  '.ppt': 'powerpoint',
  '.pptx': 'powerpoint',
  '.pptm': 'powerpoint',
  '.pps': 'powerpoint',
  '.ppsx': 'powerpoint',
  '.ppsm': 'powerpoint',
  '.pot': 'powerpoint',
  '.potx': 'powerpoint',
  '.potm': 'powerpoint',
  '.odp': 'slide',
  '.key': 'keynote',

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
  return VISUALS[EXT_VISUAL[ext] ?? 'plain'];
}
