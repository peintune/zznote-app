/**
 * @zznote/retrieval — 检索抽象与评测（RET-03）。
 *
 * - `metrics.ts`：指标计算（纯函数，可单测）
 * - `dataset.ts`：数据集加载与严格校验
 * - `retriever.ts`：`Retriever` 接口 + quick 基线 + 评测执行
 * - `report.ts`：Markdown 报告渲染（评测结果的交付形态）
 *
 * deep 模式（SAG2 多跳 + JEV 判定）由 RET-02 交付，见 docs/handbook/08-retrieval-sag2.md。
 */

export { DatasetError, listDatasets, loadDataset, validateDataset } from './dataset';
export {
  MULTI_HOP_MIN_GAIN,
  SYNONYM_MAX_DROP,
  compare,
  coverageAt,
  hop2Recall,
  normalizePath,
  percentile,
  recallAt,
  summarize,
} from './metrics';
export type { Comparison, EvalQuestion, EvalRun, EvalSummary, KindSummary } from './metrics';
export { renderReport } from './report';
export * from './deep';
export { QuickRetriever, evaluate } from './retriever';
export { buildSyntheticDataset, writeSyntheticDataset } from './synth';
export type { SynthQuestion, SynthResult } from './synth';
export type { Hit, RetrieveOptions, Retriever, RunOptions } from './retriever';

/** 包名常量（`tests/workspace.test.ts` 用它验证 workspace 链接）。 */
export const PACKAGE_NAME = '@zznote/retrieval' as const;
