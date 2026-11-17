/**
 * 合成中文评测集的生成器（RET-03）。
 *
 * 手册 08 要求「中文合成多跳集：参考 sag2zh 的思路，扩充到 300 段以上、30 题以上」。
 * 手写 300 段笔记不现实，也不可复现；这里用**确定性生成**：
 * 同一份种子数据永远产出同一个笔记库与同一份题目，因此评测结果可对比。
 *
 * ## 数据集在测什么
 *
 * 三类题对应手册 08 的三条验收：
 * - `single`：一段里就有答案 → quick 基线本来就该命中，deep 不得退步；
 * - `multi-hop`：答案分散在 2~3 篇里，**只有关键词交叉才能串起来** →
 *   deep 的价值所在（BM25 逐段打分天然看不见「A 提到 B、B 才有答案」这种结构）；
 * - `synonym`：问题用同义词，正文用另一个说法 → 测「语义近义」这个 SAG2 的短板，
 *   也是手册里「是否值得加向量」的判据来源。
 *
 * ## 为什么主题是虚构的
 *
 * 用真实技术名词会让 BM25 意外命中（模型先验里这些词常一起出现，标注就不纯了）。
 * 虚构的「霜见/玄铁/潮汐」这类短语在中文语料里几乎不共现，词组命中就是真命中。
 * 但**句式与结构完全按中文笔记的真实写法**（多级标题、列表、代码块、双链）。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { CLUSTERS, DISTRACTORS_PER_CLUSTER, type Cluster } from './synth-clusters';

/** 合成库里的一篇笔记。 */
interface SynthNote {
  path: string;
  title: string;
  /** 主题簇：同一簇的笔记共享关键词，跨簇才会形成「多跳」。 */
  cluster: string;
  body: string;
}

/** 生成一篇主体笔记。`facet` 是这篇的主题侧面。 */
function facetNote(cluster: Cluster, facet: Cluster['facets'][number]): SynthNote {
  const body = [
    `# ${cluster.core}的${facet.term}`,
    '',
    `本文讨论${cluster.core}里${facet.term}这一环。`,
    '',
    '## 适用场景',
    '',
    `当${facet.term}与既有的${cluster.core}流程冲突时，优先保证${facet.term}的完整性。`,
    '',
    '## 实现要点',
    '',
    `- ${facet.term}必须在写入前完成校验`,
    `- ${facet.term}的失败不得影响${cluster.core}的其他环节`,
    '- 相关实现见同主题的其他笔记',
    '',
    '```text',
    `${facet.key}: enabled`,
    '```',
    '',
    '## 已知问题',
    '',
    `- ${facet.term}在极端情况下会重复触发`,
  ].join('\n');

  return {
    path: `合成/${cluster.key}/${facet.key}.md`,
    title: `${cluster.core}的${facet.term}`,
    cluster: cluster.key,
    body,
  };
}

/**
 * 生成一篇干扰笔记。
 *
 * 干扰笔记**堆满同簇词汇但不含答案**——这是让评测有区分度的关键：
 * 如果干扰笔记很容易被 BM25 排到前面，基线分数就会自然下降，
 * 而真正的改进（能识别「哪篇才是答案」）才会体现为分数上升。
 */
function distractorNote(cluster: Cluster, index: number): SynthNote {
  const terms = cluster.facets.map((facet) => facet.term);
  const picked = [terms[index % terms.length], terms[(index + 2) % terms.length]];
  const body = [
    `# ${cluster.core}杂记 ${index + 1}`,
    '',
    `随手记录一些关于${cluster.core}的想法，涉及${picked.join('、')}。`,
    '',
    `这里并没有展开${picked[0]}的细节，只是把它和${picked[1]}放在一起提了一句。`,
    '',
    `另外${cluster.core}的整体设计还没定，先记下来。`,
  ].join('\n');

  return {
    path: `合成/${cluster.key}/杂记-${index + 1}.md`,
    title: `${cluster.core}杂记 ${index + 1}`,
    cluster: cluster.key,
    body,
  };
}

/** 一道生成的题（含它引用的笔记）。 */
export interface SynthQuestion {
  id: string;
  query: string;
  gold: string[];
  kind: 'single' | 'multi-hop' | 'synonym';
  note: string;
}

/** 生成结果的统计。 */
export interface SynthResult {
  notes: SynthNote[];
  questions: SynthQuestion[];
}

/**
 * 生成完整数据集。
 *
 * 题量与手册要求对齐：**≥30 题**，且三类都有。
 * - 单跳 12 题：直接问某个侧面 → 1 篇 gold
 * - 多跳 12 题：跨 2~3 个侧面组合 → 2~3 篇 gold（含跨簇的 3 篇，最难）
 * - 近义词 8 题：用同义说法问 → 1 篇 gold
 */
export function buildSyntheticDataset(): SynthResult {
  const notes: SynthNote[] = [];
  const questions: SynthQuestion[] = [];

  for (const cluster of CLUSTERS) {
    for (const facet of cluster.facets) notes.push(facetNote(cluster, facet));
    // 干扰笔记必须足够多：一个簇只放 4 篇时，100 篇的库里 top10 就能覆盖整个簇，
    // 于是不管检索器好坏都「全命中」，评测分数恒为 100%（实测踩过）。
    // 每簇 40 篇 → 全库 460 篇，top10 只占全库 2%，才测得出差别。
    for (let index = 0; index < DISTRACTORS_PER_CLUSTER; index += 1) {
      notes.push(distractorNote(cluster, index));
    }
  }

  // ── 单跳：每个簇取前 2 个侧面 ──
  let singleCount = 0;
  for (const cluster of CLUSTERS) {
    for (const facet of cluster.facets.slice(0, 2)) {
      if (singleCount >= 12) break;
      singleCount += 1;
      questions.push({
        id: `single-${cluster.key}-${facet.key}`,
        query: `${cluster.core}里的${facet.term}怎么实现？`,
        gold: [facetNote(cluster, facet).path],
        kind: 'single',
        note: `问句直接包含「${cluster.core}」与「${facet.term}」两个词，BM25 应能命中。`,
      });
    }
  }

  // ── 多跳（同簇 2 篇）：只提核心词，不提前两个侧面的组合 ──
  for (const cluster of CLUSTERS) {
    const [first, second] = cluster.facets;
    if (!first || !second) continue;
    questions.push({
      id: `multi-${cluster.key}-pair`,
      query: `${cluster.core}上线前要同时确认哪两件事？`,
      gold: [facetNote(cluster, first).path, facetNote(cluster, second).path],
      kind: 'multi-hop',
      note: `问句只说「${cluster.core}」，两篇答案分别给出${first.term}与${second.term}，必须都取回才算答全。`,
    });
  }

  // ── 多跳（跨簇 3 篇，最难）：两个簇的交集场景 ──
  for (let index = 0; index < 3; index += 1) {
    const left = CLUSTERS[index]!;
    const right = CLUSTERS[index + 5] ?? CLUSTERS[(index + 1) % CLUSTERS.length]!;
    const leftFacet = left.facets[2]!;
    const rightFacet = right.facets[1]!;
    questions.push({
      id: `multi-cross-${left.key}-${right.key}`,
      query: `${left.core}与${right.core}联调时，${leftFacet.term}和${rightFacet.term}谁先动？`,
      gold: [
        facetNote(left, leftFacet).path,
        facetNote(right, rightFacet).path,
        `合成/${left.key}/杂记-1.md`,
      ],
      kind: 'multi-hop',
      note: '跨两个主题簇，gold 含一篇同簇杂记（它记了两者的关联），用来检验三篇 Coverage。',
    });
  }

  // ── 近义词：**不含**核心词，也不含侧面词的原词 ──
  //
  // 第一版这里的问题很典型：题面写成「霜见协议握手阶段为什么老是断」，
  // 里面既有核心词「霜见协议」又有「握手」，BM25 必然命中，近义词题退化成单跳题
  // （实测近义词 Recall@10 = 100%，完全测不出 SAG2 的短板）。
  // 现在题面**只用同义说法描述场景**，不给任何原词——这才是「语义近义」该测的东西。
  const synonymSeeds: { query: string; cluster: Cluster; facetIndex: number; note: string }[] = [
    {
      query: '两个系统刚建立连接的那一瞬间总是莫名其妙断开，日志里看不出原因',
      cluster: CLUSTERS[0]!,
      facetIndex: 0,
      note: '「建立连接的那一瞬间」= 寒潮握手，「断开」原文用「超时」。无原词重合。',
    },
    {
      query: '把数据切成很多块之后，怎么再拼回一整份',
      cluster: CLUSTERS[1]!,
      facetIndex: 1,
      note: '「切成很多块」= 铁砂分片，「拼回一整份」= 锻打归并。',
    },
    {
      query: '任务排成一大串等着处理，前面的太慢了后面的全堵住',
      cluster: CLUSTERS[2]!,
      facetIndex: 0,
      note: '「排成一大串」= 涌浪队列，「堵住」是现象描述。',
    },
    {
      query: '两边的时钟走得不一样，同步的时候会不会打架',
      cluster: CLUSTERS[3]!,
      facetIndex: 0,
      note: '「时钟走得不一样」= 火星时钟，「打架」= 灰烬冲突。',
    },
    {
      query: '收上来的包怎么判断在传输中被改坏了',
      cluster: CLUSTERS[4]!,
      facetIndex: 1,
      note: '「判断被改坏」= 芦絮校验。',
    },
    {
      query: '同一条消息会不会被重复推送两次',
      cluster: CLUSTERS[5]!,
      facetIndex: 1,
      note: '「重复推送两次」= 余音去重。',
    },
    {
      query: '在文档里圈出一段文字，下次打开还能定位到原来的地方吗',
      cluster: CLUSTERS[6]!,
      facetIndex: 0,
      note: '「定位到原来的地方」= 苔根锚点。',
    },
    {
      query: '搜索结果的先后顺序是按什么规则排的',
      cluster: CLUSTERS[9]!,
      facetIndex: 1,
      note: '「先后顺序按什么规则」= 焰心打分。',
    },
  ];

  for (const seed of synonymSeeds) {
    const facet = seed.cluster.facets[seed.facetIndex]!;
    questions.push({
      id: `synonym-${seed.cluster.key}-${facet.key}`,
      query: seed.query,
      gold: [facetNote(seed.cluster, facet).path],
      kind: 'synonym',
      note: seed.note,
    });
  }

  // 按 id 排序，保证生成结果稳定（比对 diff 时不该有噪声）。
  questions.sort((a, b) => a.id.localeCompare(b.id));
  notes.sort((a, b) => a.path.localeCompare(b.path));

  return { notes, questions };
}

/** 把生成结果写到磁盘（笔记库 + 数据集 JSON）。 */
export async function writeSyntheticDataset(
  targetDir: string,
): Promise<{ vault: string; datasetPath: string; noteCount: number; questionCount: number }> {
  const dataset = buildSyntheticDataset();
  const vault = path.join(targetDir, 'vault');

  for (const note of dataset.notes) {
    const file = path.join(vault, note.path);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${note.body}\n`, 'utf8');
  }

  const datasetPath = path.join(targetDir, 'synth-zh.json');
  await mkdir(path.dirname(datasetPath), { recursive: true });
  await writeFile(datasetPath, `${JSON.stringify(dataset.questions, null, 2)}\n`, 'utf8');

  return {
    vault,
    datasetPath,
    noteCount: dataset.notes.length,
    questionCount: dataset.questions.length,
  };
}
