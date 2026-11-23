/**
 * 导出的公共类型（EXP-01 / EXP-02）。
 *
 * 从 `engine.ts` 抽出来：`docx-export.ts` 要引用 `ExportRequest`/`ExportResult`，
 * 而 `engine.ts` 又要 import `exportWord`——类型放在 engine 里会形成循环依赖。
 */

/** 导出格式。 */
export type ExportFormat = 'markdown-zip' | 'html' | 'docx';

/** 待导出的笔记。 */
export interface ExportNote {
  /** 笔记库内相对路径。 */
  path: string;
  /** 文件内容。 */
  content: string;
}

/** 待打包的附件。 */
export interface ExportAttachment {
  /** 笔记库内相对路径。 */
  path: string;
  data: Uint8Array;
}

/** 链接改写策略。 */
export interface LinkOptions {
  /** 把 `[[目标]]` 转成 `[目标](目标.md)` 这类标准 Markdown 链接。 */
  convertWikiLinks: boolean;
  /** 把 `[[目标|别名]]` 的别名保留为显示文字。 */
  keepAlias: boolean;
}

/** 导出请求。 */
export interface ExportRequest {
  format: ExportFormat;
  notes: readonly ExportNote[];
  /** 附件（Markdown zip 会一并打包；HTML 用于内联图片）。 */
  attachments?: readonly ExportAttachment[];
  links?: LinkOptions;
  /** 时间戳，用 `Date` 而非 `number` 便于直接给 zip。 */
  now?: Date;
  /** 收紧模型生成的 HTML，隔离脚本、原始标签和远程资源。 */
  safeHtml?: boolean;
}

/** 导出结果。 */
export interface ExportResult {
  /** 建议的下载文件名。 */
  fileName: string;
  mime: string;
  data: Uint8Array;
  /** 统计，用于报告与测试断言。 */
  stats: {
    notes: number;
    attachments: number;
    /** HTML 里内联成功的图片数。 */
    inlinedImages: number;
    /** 改写过的链接数。 */
    rewrittenLinks: number;
  };
  warnings: string[];
}

// 解析器在 `parse.ts`（`docx.ts` 也要用，放这里会形成循环依赖）。
export { parseForExport } from './parse';
