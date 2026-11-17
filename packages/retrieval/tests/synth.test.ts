/**
 * 合成评测集（RET-03）。
 *
 * 合成集是评测的**基础设施**，它自身的质量决定评测结论可信不可信。
 * 这里钉住三件事：
 * 1. 生成是**确定性的**（同输入同输出），否则两次 run 无法对比；
 * 2. 题目确实覆盖三类，且题量满足手册（≥30 题、≥300 段）；
 * 3. 近义词题**不能含原词**——这是第一版踩过的坑（题面含核心词 → 退化成单跳题）。
 */

import { describe, expect, it } from 'vitest';

import { buildSyntheticDataset, normalizePath } from '../src/index';

describe('确定性', () => {
  it('两次生成结果完全一致', () => {
    const a = buildSyntheticDataset();
    const b = buildSyntheticDataset();
    expect(a.questions).toEqual(b.questions);
    expect(a.notes.map((note) => note.path)).toEqual(b.notes.map((note) => note.path));
  });
});

describe('规模满足手册要求', () => {
  const dataset = buildSyntheticDataset();

  it('题量 ≥ 30', () => {
    // 手册 08：「30 题以上」。
    expect(dataset.questions.length).toBeGreaterThanOrEqual(30);
  });

  it('笔记数远超 300 段（每篇至少 3 段）', () => {
    const paragraphs = dataset.notes.reduce((sum, note) => sum + note.body.split('\n\n').length, 0);
    expect(paragraphs).toBeGreaterThanOrEqual(300);
  });

  it('三类题都有，且多跳不少于 10 题', () => {
    const kinds = new Set(dataset.questions.map((question) => question.kind));
    expect(kinds).toEqual(new Set(['single', 'multi-hop', 'synonym']));
    expect(
      dataset.questions.filter((question) => question.kind === 'multi-hop').length,
    ).toBeGreaterThanOrEqual(10);
  });

  it('每题引用的 gold 都真实存在于生成的库里', () => {
    const paths = new Set(dataset.notes.map((note) => note.path));
    const missing = dataset.questions.flatMap((question) =>
      question.gold.filter((target) => !paths.has(target)),
    );
    expect(missing).toEqual([]);
  });

  it('文件名不重复', () => {
    const paths = dataset.notes.map((note) => note.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe('近义词题的设计约束', () => {
  const dataset = buildSyntheticDataset();
  const synonyms = dataset.questions.filter((question) => question.kind === 'synonym');

  it('题面不含核心词', () => {
    // 核心词就是「霜见协议」这一类虚构名词。题面里出现它，
    // BM25 必然命中，题目就不再测近义能力（第一版实际踩过：近义词 Recall 100%）。
    const cores = ['霜见', '玄铁', '潮汐', '余烬', '芦管', '铜铃', '苔衣', '铁砧', '羽管', '灯芯'];
    for (const question of synonyms) {
      for (const core of cores) {
        expect(question.query, `${question.id} 题面含核心词「${core}」`).not.toContain(core);
      }
    }
  });

  it('题面不含任何侧面词的原词', () => {
    // 侧面词形如「寒潮握手」「铁砂分片」。题面若含「握手」「分片」，同样就是词面匹配。
    const facetTerms = dataset.notes
      .filter((note) => !note.path.includes('杂记'))
      .map((note) => note.title.replace(/^.*的/, ''));
    for (const question of synonyms) {
      for (const term of facetTerms) {
        expect(question.query, `${question.id} 题面含侧面词「${term}」`).not.toContain(term);
      }
    }
  });

  it('每题都有标注理由', () => {
    // 没有理由的近义词标注无法复核，等于不可信。
    for (const question of synonyms) {
      expect(question.note, `${question.id} 缺 note`).toBeTruthy();
    }
  });
});

describe('多跳题的设计约束', () => {
  const dataset = buildSyntheticDataset();

  it('跨簇题的 gold 分布在多个簇', () => {
    const cross = dataset.questions.filter((question) => question.id.startsWith('multi-cross-'));
    expect(cross.length).toBeGreaterThanOrEqual(3);
    for (const question of cross) {
      const clusters = new Set(question.gold.map((path) => normalizePath(path).split('/')[1]));
      expect(clusters.size, `${question.id} 的 gold 应跨簇`).toBeGreaterThanOrEqual(2);
    }
  });

  it('同簇配对题的 gold 是两篇不同的笔记', () => {
    const pairs = dataset.questions.filter(
      (question) =>
        question.kind === 'multi-hop' &&
        question.id.startsWith('multi-') &&
        !question.id.includes('cross'),
    );
    for (const question of pairs) {
      expect(new Set(question.gold).size).toBe(question.gold.length);
    }
  });
});
