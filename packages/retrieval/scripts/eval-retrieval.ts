/**
 * 检索评测 CLI（RET-03）。
 *
 * 用法（手册 08 的命令形状）：
 *
 * ```bash
 * pnpm eval:retrieval -- --dataset synth-zh            # 生成合成库并跑 quick 基线
 * pnpm eval:retrieval -- --dataset synth-zh --compare  # 与上次 run 对比
 * pnpm eval:retrieval -- --vault ~/我的笔记库 --dataset real-zh
 * ```
 *
 * ## 关键行为
 *
 * - **输出写到 `eval/runs/<时间戳>/`，不提交仓库**（手册 08 明确要求）：
 *   评测产物含笔记路径与问题原文，提交进仓库等于把笔记内容带进版本历史。
 * - **合成数据集每次现场生成**，不落进仓库：300+ 篇笔记的正文会淹没真正的代码。
 * - **退出码有意义**：对比未通过验收时返回 1，便于在 CI 里当门禁用。
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { VaultIndexer } from '@zznote/index';

import {
  DeepRetriever,
  QuickRetriever,
  asRetriever,
  compare,
  evaluate,
  loadDataset,
  renderReport,
  summarize,
  writeSyntheticDataset,
  type EvalSummary,
  type Retriever,
} from '../src/index.ts';

/**
 * 仓库根。
 *
 * 由 `run-eval.mjs` 用环境变量传入，而不是从 `import.meta.url` 推：
 * 脚本被打包成 CJS 且在临时目录里执行，`import.meta` 在 CJS 下不可用，
 * 而 `__dirname` 指向临时目录。传进来最可靠，也让「报告写到哪」显式可见。
 */
const ROOT = process.env.ZZNOTE_EVAL_ROOT ?? process.cwd();
const RUNS_DIR = path.join(ROOT, 'eval', 'runs');
const DATASETS_DIR = path.join(ROOT, 'eval', 'retrieval', 'datasets');

/** 时间戳目录名：`20261115-133000`，本地时间（人读的）。 */
function stamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return [
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`,
  ].join('-');
}

/**
 * 找最近一次同数据集的 run（用于 `--compare`）。
 *
 * `exclude` 必须传当前 run 的目录名：生成合成集时已经把它建出来了（空目录），
 * 不排除的话「最近一次」就是它自己，读 `summary.json` 失败 → 永远显示「没有历史」。
 */
async function latestRun(
  dataset: string,
  mode: string,
  exclude: string,
): Promise<EvalSummary | null> {
  let entries: string[];
  try {
    entries = await readdir(RUNS_DIR);
  } catch {
    return null;
  }
  const candidates = entries
    .filter((name) => name.includes(`-${dataset}-${mode}`) && name !== exclude)
    .sort();
  const latest = candidates.at(-1);
  if (!latest) return null;
  try {
    const raw = await readFile(path.join(RUNS_DIR, latest, 'summary.json'), 'utf8');
    return JSON.parse(raw) as EvalSummary;
  } catch {
    return null;
  }
}

/**
 * 构造检索器。
 *
 * deep 的判定器在评测里用「假判定器」：它按 BM25 排名给分（rank 0 → 0.9 递减）。
 * 这不是在测 deep 的**质量**，而是测它**跑不跑得通**——真实质量要配 AI 后才有意义，
 * 而那属于 RET-03 手册里「需真实模型」的部分。
 *
 * 之所以保留这个模式：没有它，deep 的代码在 CI 里完全跑不到，
 * 而「多跳循环有死循环」「trace 字段没填」这类问题只有真跑才暴露。
 */
async function buildRetriever(
  mode: string,
  indexer: VaultIndexer,
  stubJudge: boolean,
): Promise<Retriever> {
  if (mode === 'quick') return new QuickRetriever(indexer);
  if (!stubJudge) {
    console.error('deep 模式需要判定模型。评测请加 --stub-judge（假判定器，只验证管线）。');
    throw new Error('missing judge');
  }
  const { segmentTerms } = await import('@zznote/index');
  const deep = new DeepRetriever(
    indexer,
    async (input) => ({
      // 按候选顺序给递减分：模拟「模型认可 BM25 排序」这个理想判定器。
      items: input.candidates.map((candidate, index) => ({
        id: candidate.id,
        score: Math.max(0.2, 0.9 - index * 0.05),
        role: (index < 2 ? 'bridge' : 'answer') as 'bridge' | 'answer',
      })),
      sufficient: false,
      missing: '',
    }),
    { segment: segmentTerms, stopwords: new Set<string>() },
  );
  return asRetriever(deep);
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      dataset: { type: 'string', default: 'synth-zh' },
      vault: { type: 'string' },
      mode: { type: 'string', default: 'quick' },
      limit: { type: 'string', default: '20' },
      compare: { type: 'boolean', default: false },
      'timeout-ms': { type: 'string', default: '30000' },
      'keep-vault': { type: 'boolean', default: false },
      'stub-judge': { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
    },
    allowPositionals: true,
  });

  const datasetName = values.dataset ?? 'synth-zh';
  const mode = values.mode ?? 'quick';
  const limit = Number(values.limit ?? 20);
  const runDir = path.join(RUNS_DIR, `${stamp()}-${datasetName}-${mode}`);

  if (mode !== 'quick' && mode !== 'deep') {
    console.error(`--mode 只支持 quick / deep，实际 ${mode}`);
    return 2;
  }
  if (!Number.isInteger(limit) || limit < 10) {
    console.error(`--limit 必须是 ≥10 的整数（要能算 Recall@10），实际 ${values.limit}`);
    return 2;
  }

  // ── 1. 准备笔记库与数据集 ──
  let vault = values.vault;
  let datasetPath: string;

  if (datasetName === 'synth-zh' && !vault) {
    // 合成库放到 run 目录里：不污染仓库，也不与上次的库混在一起。
    await mkdir(runDir, { recursive: true });
    const generated = await writeSyntheticDataset(path.join(runDir, 'dataset'));
    vault = generated.vault;
    datasetPath = generated.datasetPath;
    console.log(`[eval] 生成合成库：${generated.noteCount} 篇笔记 / ${generated.questionCount} 题`);
  } else {
    if (!vault) {
      console.error('用真实笔记库时必须给 --vault');
      return 2;
    }
    datasetPath = path.join(DATASETS_DIR, `${datasetName}.json`);
  }

  const questionBank = await loadDataset(datasetPath, {});
  console.log(`[eval] 数据集 ${datasetName}：${questionBank.length} 题`);

  // ── 2. 建索引（评测必须对全库建索引，否则「没命中」可能只是没索引到） ──
  const indexer = new VaultIndexer({ vaultRoot: vault });
  try {
    const progress = await indexer.reindexAll();
    const status = await indexer.status();
    console.log(
      `[eval] 索引完成：${progress.indexed} 篇 / ${status.chunks} 块（跳过 ${progress.skipped}，用时 ${progress.elapsedMs}ms）`,
    );

    // 校验 gold 是否都真实存在——标注写错路径会让分数失真，必须在这里拦下。
    const files = await indexer.listPaths(100_000);
    const existing = new Set(files.map((file) => file.path));
    const missing = questionBank.flatMap((question) =>
      question.gold
        .filter((target) => !existing.has(target))
        .map((target) => `${question.id}: ${target}`),
    );
    if (missing.length > 0) {
      console.error(`[eval] 数据集引用不存在的文件（${missing.length} 条）：`);
      for (const item of missing.slice(0, 10)) console.error(`  - ${item}`);
      return 2;
    }

    // ── 3. 跑评测 ──
    // 选择检索器。deep 需要一个判定函数：`--stub-judge` 时用「BM25 排名折算分」
    // 的假判定器——它不代表真实效果，但能验证 deep 的**管线**（跳数、去重、trace）
    // 在真实索引上跑得通，且不需要配 AI。
    const retriever = await buildRetriever(mode, indexer, Boolean(values['stub-judge']));
    const { runs, failures } = await evaluate(retriever, questionBank, {
      limit,
      timeoutMs: Number(values['timeout-ms'] ?? 30_000),
      onProgress: (done, total) => {
        if (done % 5 === 0 || done === total) process.stdout.write(`\r[eval] ${done}/${total}`);
      },
    });
    process.stdout.write('\n');

    // 调试：`--verbose` 时打印每题实际返回，便于判断「分数是真是假」。
    // 这一层是必要的——评测第一次跑出 100% 时，靠它才发现返回条数远大于库规模。
    if (values.verbose) {
      for (const run of runs.slice(0, 5)) {
        console.log(`\n[debug] ${run.id}: ${run.retrieved.length} 条`);
        for (const hit of run.retrieved.slice(0, 3)) console.log(`  ${hit}`);
      }
      const sizes = runs.map((run) => run.retrieved.length);
      console.log(`\n[debug] 返回条数 min=${Math.min(...sizes)} max=${Math.max(...sizes)}`);
    }

    const summary = summarize(questionBank, runs);

    // ── 4. 写报告 ──
    await mkdir(runDir, { recursive: true });
    const generatedAt = new Date().toISOString();
    const comparison = values.compare
      ? await latestComparison(datasetName, mode, summary, path.basename(runDir))
      : undefined;

    const report = renderReport(
      summary,
      {
        dataset: datasetName,
        mode,
        count: questionBank.length,
        generatedAt,
        failures,
        ...(comparison ? { comparison, baselineName: '上一次 run' } : {}),
      },
      questionBank,
      runs,
    );

    await writeFile(path.join(runDir, 'report.md'), `${report}\n`, 'utf8');
    await writeFile(
      path.join(runDir, 'summary.json'),
      `${JSON.stringify(summary, null, 2)}\n`,
      'utf8',
    );
    await writeFile(path.join(runDir, 'runs.json'), `${JSON.stringify(runs, null, 2)}\n`, 'utf8');

    console.log('');
    console.log(`Recall@5  ${(summary.recall5 * 100).toFixed(1)}%`);
    console.log(`Recall@10 ${(summary.recall10 * 100).toFixed(1)}%`);
    console.log(`Coverage@10 ${(summary.coverage10 * 100).toFixed(1)}%`);
    console.log(`p95 ${summary.p95.toFixed(0)}ms`);
    console.log(`[eval] 报告：${path.relative(ROOT, path.join(runDir, 'report.md'))}`);

    if (comparison && !comparison.pass) {
      console.error('');
      console.error('[eval] 对比未通过验收：');
      for (const reason of comparison.reasons) console.error(`  - ${reason}`);
      return 1;
    }

    return 0;
  } finally {
    // `VaultIndexer` 没有公开 close（worker 侧由 `close` RPC 处理），
    // 这里只需让进程退出即可——SQLite 是 WAL 模式，进程退出即落盘。
  }
}

/** `--compare`：与最近一次同数据集同模式的 run 比。 */
async function latestComparison(
  dataset: string,
  mode: string,
  current: EvalSummary,
  currentRun: string,
): Promise<ReturnType<typeof compare> | undefined> {
  const baseline = await latestRun(dataset, mode, currentRun);
  if (!baseline) {
    console.log('[eval] 没有历史 run 可比对，跳过对比');
    return undefined;
  }
  return compare(baseline, current);
}

/** `--list` 之类的辅助入口留给后续；这里只导出数据集目录常量便于测试。 */
export { DATASETS_DIR, RUNS_DIR };

/** 入口：CJS 产物不支持顶层 await，所以用 `.then()` 挂退出码。 */
main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    // 未捕获异常必须打出完整栈：评测脚本出错时最需要知道「哪一步崩了」。
    console.error(error);
    process.exitCode = 2;
  },
);
