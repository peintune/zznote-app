/**
 * 网页剪藏（IMP-05）。
 *
 * - `extract.ts`：正文提取（按文本密度打分，不引 Readability/jsdom）
 * - `images.ts`：懒加载图片地址归一（公众号 `data-src` 是最常见的坑）
 * - `pipeline.ts`：HTML → Markdown 的完整管线（图片下载可注入）
 *
 * 抓页面与下载图片由主进程注入：本包必须保持纯 Node（要在 MCP 进程与测试里跑）。
 */

export { extractArticle, serialize, textOf } from './extract';
export type { ExtractResult } from './extract';
export { absoluteUrl, collectImages, isPlaceholder, pickImageUrl, rewriteImages } from './images';
export type { ClipImage } from './images';
export { clipPage, extFromUrl, imageFileName } from './pipeline';
export type { ClipOptions, ClipResult, ImageFetcher } from './pipeline';
