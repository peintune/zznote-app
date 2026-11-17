/**
 * 评测报告的 Markdown 渲染（RET-03）。
 *
 * 报告是评测的**唯一交付形态**——手册 08 要求「改检索的 PR 必须附上评测结果」，
 * 所以输出必须是能直接贴进 PR 的 Markdown，而不是控制台里滚过去的一堆数字。
 *
 * 设计取舍：
 * - **不用表格画进度条**：`████` 在不同字体下会错位，且 Markdown 表格里没法对齐长度。
 *   直接用数字 + 两位小数，需要判断时看差值行。
 * - **对比区块放在最前**：审阅者先看「够不够格合」，再看明细。
 * - **未达标的项用 `❌` 单独标出并写明差多少**：避免「数字很多但看不出该不该合」。
 */

import type { Comparison, EvalQuestion, EvalRun, EvalSummary } from './metrics';

/** 百分比格式化：内部 0–1，展示成 `83.3%`。 */
function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

/** 带符号的百分点差值（`+10.0pp` / `-2.1pp`）。 */
function pp(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${(value * 100).toFixed(1)}pp`;
}

function ms(value: number): string {
  return `${value.toFixed(0)}ms`;
}

const KIND_LABEL: Record<EvalQuestion['kind'], string> = {
  single: '单跳',
  'multi-hop': '多跳',
  synonym: '近义词',
};

/** 报告元信息。 */
export interface ReportMeta {
  /** 数据集名（文件名或代号）。 */
  dataset: string;
  /** 检索模式（`quick` / `deep`）。 */
  mode: string;
  /** 题数。 */
  count: number;
  /** 生成时间（ISO，由调用方传入以保证可复现）。 */
  generatedAt: string;
  /** 单题失败清单（超时/异常），为空时不输出该区块。 */
  failures?: readonly { id: string; error: string }[];
  /** 与基线对比的结果；为空时不输出对比区块。 */
  comparison?: Comparison;
  /** 基线名（对比时显示）。 */
  baselineName?: string;
}

/** 渲染完整报告。 */
export function renderReport(
  summary: EvalSummary,
  meta: ReportMeta,
  questions: readonly EvalQuestion[],
  runs: readonly EvalRun[],
): string {
  const lines: string[] = [];

  lines.push(`# 检索评测报告 · ${meta.dataset} · ${meta.mode}`);
  lines.push('');
  lines.push(
    `- 数据集：\`${meta.dataset}\`（${meta.count} 题）`,
    `- 模式：\`${meta.mode}\``,
    `- 生成时间：${meta.generatedAt}`,
    `- 单题失败：${meta.failures?.length ?? 0} 题`,
  );
  lines.push('');

  // ── 对比（放最前：先看够不够格合） ──
  if (meta.comparison) {
    const { comparison } = meta;
    lines.push(`## 与 ${meta.baselineName ?? 'baseline'} 对比`);
    lines.push('');
    lines.push(comparison.pass ? '**结论：通过验收**' : '**结论：未通过验收**');
    lines.push('');
    lines.push('| 指标 | 差值 | 门槛 |');
    lines.push('|---|---|---|');
    lines.push(
      `| 多跳 Recall@10 | ${pp(comparison.delta['multiHop.recall10'] ?? 0)} | ≥ +10.0pp |`,
      `| 近义词 Recall@10 | ${pp(comparison.delta['synonym.recall10'] ?? 0)} | ≥ -2.0pp |`,
      `| 整体 Recall@10 | ${pp(comparison.delta.recall10 ?? 0)} | — |`,
      `| 二跳召回 | ${pp(comparison.delta.hop2Recall ?? 0)} | — |`,
      `| 平均判定次数 | ${(comparison.delta.avgJudgeCalls ?? 0).toFixed(2)} | — |`,
      `| 平均输入 token | ${(comparison.delta.avgInputTokens ?? 0).toFixed(0)} | — |`,
      `| p95 延迟 | ${ms(comparison.delta.p95 ?? 0)} | — |`,
    );
    lines.push('');
    if (comparison.reasons.length > 0) {
      lines.push('未通过原因：');
      for (const reason of comparison.reasons) lines.push(`- ❌ ${reason}`);
      lines.push('');
    }
  }

  // ── 总览 ──
  lines.push('## 总览');
  lines.push('');
  lines.push('| 指标 | 值 |');
  lines.push('|---|---|');
  lines.push(
    `| Recall@5 | ${pct(summary.recall5)} |`,
    `| Recall@10 | ${pct(summary.recall10)} |`,
    `| Coverage@10 | ${pct(summary.coverage10)} |`,
    `| 二跳召回 | ${pct(summary.hop2Recall)} |`,
    `| 平均判定次数 | ${summary.avgJudgeCalls.toFixed(2)} |`,
    `| 平均输入 token | ${summary.avgInputTokens.toFixed(0)} |`,
    `| p50 延迟 | ${ms(summary.p50)} |`,
    `| p95 延迟 | ${ms(summary.p95)} |`,
  );
  lines.push('');

  // ── 分类 ──
  lines.push('## 按题型');
  lines.push('');
  lines.push('| 题型 | 题数 | Recall@5 | Recall@10 | Coverage@10 |');
  lines.push('|---|---|---|---|---|');
  for (const kind of ['single', 'multi-hop', 'synonym'] as const) {
    const item = summary.byKind[kind];
    lines.push(
      `| ${KIND_LABEL[kind]} | ${item.count} | ${pct(item.recall5)} | ${pct(item.recall10)} | ${pct(item.coverage10)} |`,
    );
  }
  lines.push('');

  // ── 逐题明细（漏掉的题要能一眼看到，否则无法改进） ──
  const byId = new Map(runs.map((run) => [run.id, run]));
  const missed = questions.filter((question) => {
    const run = byId.get(question.id);
    if (!run) return true;
    const top = new Set(run.retrieved.slice(0, 10));
    return !question.gold.some((path) => top.has(path));
  });

  if (missed.length > 0) {
    lines.push(`## 未命中的题（${missed.length} / ${questions.length}）`);
    lines.push('');
    lines.push('| id | 题型 | 问题 | gold | 实际 top3 |');
    lines.push('|---|---|---|---|---|');
    for (const question of missed) {
      const run = byId.get(question.id);
      const top3 = (run?.retrieved ?? []).slice(0, 3).join('<br>') || '（无结果）';
      lines.push(
        `| ${question.id} | ${KIND_LABEL[question.kind]} | ${question.query} | ${question.gold.join('<br>')} | ${top3} |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
