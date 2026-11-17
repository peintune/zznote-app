/**
 * CSV / TSV 解析（PV-01）。
 *
 * 手写状态机而不是引 `papaparse`：需求只有「解析成二维数组用于展示」，
 * 一个 50 行的 RFC 4180 最小实现比引依赖更可控，导出（EXP 系列）时还能复用。
 *
 * 支持：
 * - 双引号包裹的字段（内部可含分隔符与换行）
 * - `""` 转义成一个字面量 `"`
 * - CRLF 与 LF 两种行尾
 */

/** 解析结果。 */
export interface CsvTable {
  /** 第一行当表头。 */
  header: string[];
  /** 数据行。 */
  rows: string[][];
  /** 列数（取所有行里最宽的一行，避免行尾缺列时错位）。 */
  columns: number;
}

/** 解析 CSV/TSV 文本为二维数组。 */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          // `""` → 一个字面量引号
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }

  // 收尾：最后一行没有换行符时也要收进去。
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/** 解析成「表头 + 数据行」的结构，便于表格渲染。 */
export function parseCsv(text: string, delimiter: string): CsvTable {
  const all = parseDelimited(text, delimiter);
  if (all.length === 0) return { header: [], rows: [], columns: 0 };

  const header = all[0] ?? [];
  const rows = all.slice(1);
  const columns = all.reduce((max, row) => Math.max(max, row.length), 0);

  return { header, rows, columns };
}

/** 按扩展名决定分隔符。 */
export function delimiterFor(relPath: string): ',' | '\t' {
  return /\.tsv$/i.test(relPath) ? '\t' : ',';
}

/**
 * 取前 N 行。
 *
 * 十万行的 CSV 直接渲染会让界面卡死；先截断再渲染，配合「切到源码看全部」。
 */
export function takeRows(table: CsvTable, limit: number): { rows: string[][]; truncated: boolean } {
  if (table.rows.length <= limit) return { rows: table.rows, truncated: false };
  return { rows: table.rows.slice(0, limit), truncated: true };
}
