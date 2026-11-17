/**
 * 全项目唯一的分词实现（手册 03 / ADR 0005）。
 * 索引侧、查询侧、扩展词、MCP 检索必须都调用这里，避免两侧词典不一致。
 */
import { isStopword } from './stopwords';

/**
 * 输出格式（过滤规则、词干规则、停用词表）任何变更都要 +1。
 * schema 的运行时指纹包含它，变更会触发删库重建（ADR 0005 决定 3）。
 */
export const SEGMENT_VERSION = 1;

const SEGMENTER = new Intl.Segmenter('zh', { granularity: 'word' });
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * 极简英文词干还原：只处理最常见的复数与进行/过去式。
 * 不追求语言学正确，只保证「索引与查询得到同一个 token」。
 */
export function stemEnglish(token: string): string {
  if (!/^[a-z]+$/.test(token) || token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith('sses')) return token.slice(0, -2);
  if (token.endsWith('ing') && token.length > 5) return token.slice(0, -3);
  if (token.endsWith('ed') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us')) {
    return token.slice(0, -1);
  }
  return token;
}

/** 过滤 !isWordLike → 小写 → 简单词干 → 停用词 → 无字母数字的碎片。 */
export function segmentTerms(text: string): string[] {
  const terms: string[] = [];
  for (const part of SEGMENTER.segment(text)) {
    if (!part.isWordLike) continue;
    const term = stemEnglish(part.segment.toLowerCase());
    if (!term || isStopword(term) || !WORD_CHAR.test(term)) continue;
    terms.push(term);
  }
  return terms;
}

/** 写入 chunks.seg / title_seg / heading_seg 的文本，用空格连接。 */
export function segment(text: string): string {
  return segmentTerms(text).join(' ');
}

/** 查询词去重，交给 buildMatchQuery() 组装 OR 语义的 FTS5 表达式。 */
export function segmentQuery(query: string): string[] {
  return [...new Set(segmentTerms(query))];
}

/** 每个 term 都包成 FTS5 字符串字面量，防止用户输入里的引号/关键字注入。 */
export function buildMatchQuery(terms: readonly string[]): string {
  return terms.map((term) => `"${term.replace(/"/g, '""')}"`).join(' OR ');
}
