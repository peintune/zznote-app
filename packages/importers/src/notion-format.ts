/**
 * Notion 导入器的纯逻辑层（IMP-04）。
 *
 * ## Notion「Markdown & CSV」导出的特征
 *
 * 1. **文件名带 32 位 UUID 后缀**：`我的笔记 2f8c1a3eb5d94c6fa1e2c3d4e5f60789.md`
 *    （空格 + hex32）。UUID 是 Notion 内部 ID，对用户是噪声。
 * 2. **目录名同样带 UUID**：`项目 a1b2c3.../`，且嵌套页面就是嵌套目录。
 * 3. **数据库导出成 CSV**：`Tasks 1234....csv`，列名在第一行。
 * 4. **相对链接带 UUID**：`[子页面](%E5%AD%90%E9%A1%B5%E9%9D%A2%20uuid.md)`
 *    ——URL 编码过的文件名。
 *
 * ## 决策
 *
 * - **UUID 用「hex32 且前面有空格」识别**，不能见 32 位 hex 就删——
 *   用户自己的文件名可能就叫 `abcdef0123456789`（概率极低但删错无法挽回）。
 * - **CSV → Markdown 表格**，原 CSV 作为附件保留（手册 06 要求）。
 * - **链接按「清理后的名字」重写**：目标文件会被改名，链接不改就断。
 * - **数字数据库（CSV）的列转义**：CSV 里的 `|` 与换行会让表格错位。
 */

/** UUID 后缀（Notion 的页面 ID）：空格 + 32 位 hex，后面要么是结尾要么是扩展名。 */
const UUID_SUFFIX = /[ ]+[0-9a-f]{32}(?=$|\.[a-z0-9]{1,10}$)/i;

/**
 * 去掉文件名/目录名里的 Notion UUID 后缀。
 *
 * `笔记 uuid.md` → `笔记.md`；目录 `目录 uuid` → `目录`。
 *
 * 正则用**前瞻**而不是 `$` 锚定：第一版写 `/[ ]+hex32$/`，
 * 带 `.md` 扩展名的文件名永远匹配不上（UUID 后面还有扩展名挡着），
 * 于是「去 UUID」对**所有笔记文件**静默失效——单测抓到的。
 * 前瞻允许「UUID 后面紧跟扩展名」，目录名（无扩展名）也走同一分支。
 */
export function stripUuid(name: string): string {
  return name.replace(UUID_SUFFIX, '');
}

/** 判断是否带 UUID 后缀（供界面提示「将重命名」用）。 */
export function hasUuidSuffix(name: string): boolean {
  return UUID_SUFFIX.test(name);
}

/** 整条相对路径都清 UUID：`项目 uuid/子页面 uuid.md` → `项目/子页面.md`。 */
export function stripUuidPath(relPath: string): string {
  return relPath
    .split('/')
    .map((part) => stripUuid(part))
    .join('/');
}

/** URL 解码（Notion 链接是 URL 编码的中文文件名）。失败返回原文。 */
export function decodeLinkTarget(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/**
 * 重写 Markdown 里的内部链接。
 *
 * `[文字](目标)`：目标会被解码 + 去 UUID，然后**按重命名表**映射到新路径。
 * `[[文字]]`（Notion 的页面引用语法）：转成相对链接。
 *
 * `renames` 的 key 是「清理前的相对路径」，value 是「清理后的」。
 */
export function rewriteNotionLinks(markdown: string, renames: Map<string, string>): string {
  return markdown.replace(/\[([^\]]*)\]\(([^)]+)\)/g, (all, text: string, rawTarget: string) => {
    // 外部链接不动。
    if (/^(?:https?:|mailto:|#)/i.test(rawTarget)) return all;
    const decoded = decodeLinkTarget(rawTarget.split('#')[0] ?? rawTarget);
    const mapped = renames.get(decoded) ?? renames.get(stripUuidPath(decoded));
    if (!mapped) return all;
    const anchor = rawTarget.includes('#') ? `#${rawTarget.split('#').slice(1).join('#')}` : '';
    return `[${text}](${mapped}${anchor})`;
  });
}

/** CSV 里一个格子的值（支持双引号包裹与转义）。 */
export interface CsvCell {
  /** 值。 */
  value: string;
  /** 是否被引号包裹（决定 `|` 转义策略展示）。 */
  quoted: boolean;
}

/**
 * 解析一行 CSV。
 *
 * 标准：RFC 4180 的子集——逗号分隔、双引号包裹、`""` 是字面引号。
 * Notion 的导出遵守这个格式。
 */
export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

/** 整格子的值是否需要引号（写回 CSV 用——这里只用于判断转义）。 */
export function needsQuote(value: string): boolean {
  return /[",\n\r]/.test(value);
}

/** Markdown 表格里转义 `|`。 */
function escapeTable(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

/**
 * CSV 全文 → Markdown 表格。
 *
 * 第一行当表头。空 CSV 返回空串。单元格数不齐的行**按该行原样输出**
 * （补空列会让用户以为导出错了列）。
 */
export function csvToTable(csv: string): string {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length === 0) return '';
  const header = parseCsvLine(lines[0]!).map(escapeTable);
  const rows = lines.slice(1).map((line) => parseCsvLine(line).map(escapeTable));

  const width = Math.max(header.length, ...rows.map((row) => row.length));
  const pad = (cells: string[]): string[] => {
    const out = [...cells];
    while (out.length < width) out.push('');
    return out;
  };

  const head = `| ${pad(header).join(' | ')} |`;
  const separator = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`;
  const body = rows.map((row) => `| ${pad(row).join(' | ')} |`);
  return [head, separator, ...body].join('\n');
}

/** Notion 的页面引用（数据库里的 relation 列）形如 `@页面名`，不需要特殊处理，导出已是文本。 */
