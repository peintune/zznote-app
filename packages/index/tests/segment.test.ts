import { Worker } from 'node:worker_threads';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  SEGMENT_VERSION,
  buildMatchQuery,
  segment,
  segmentQuery,
  segmentTerms,
  stemEnglish,
} from '../src/segment';
import { isStopword, ZH_STOPWORDS, EN_STOPWORDS } from '../src/stopwords';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const esbuild = createRequire(path.join(root, 'apps/desktop/package.json'))('esbuild') as {
  build(options: Record<string, unknown>): Promise<void>;
};

/** ADR 0005 要求复用 SPK-1 的 12 个样例做跨运行时一致性测试。 */
const SAMPLES = [
  '研究生命的起源',
  '南京市长江大桥',
  '用 React 写一个 Tiptap 编辑器，支持 Markdown 往返',
  '智慧芽专利检索系统支持 BM25 与 FTS5',
  '人工智能与机器学习在药物研发中的应用',
  '他说的确实在理',
  '2026年11月14日，Electron 44 发布',
  '结合 MySQL FTS5 与 BM25 做中文全文检索',
  '南京市长江大桥和研究生命科学',
  '知周AI笔记的双向链接与反向链接面板',
  '专利族与简单同族、FTO 自由实施分析',
  '我今天不想去上班，因为下雨了',
];

describe('segment() 规范化', () => {
  it('SPK-1 样例：中文词典切分而非按字切分', () => {
    expect(segmentTerms('研究生命的起源')).toEqual(['研究', '生命', '起源']);
    expect(segmentTerms('南京市长江大桥')).toEqual(['南京市', '长江', '大', '桥']);
    expect(segment('用 React 写一个 Tiptap 编辑器')).toContain('react');
  });

  it('英文小写、简单词干还原，短词与非纯英文不动', () => {
    expect(stemEnglish('NOTES')).toBe('NOTES');
    expect(stemEnglish('a')).toBe('a');
    expect(stemEnglish('notes')).toBe('note');
    expect(stemEnglish('studies')).toBe('study');
    expect(stemEnglish('classes')).toBe('class');
    expect(stemEnglish('indexing')).toBe('index');
    expect(stemEnglish('indexed')).toBe('index');
    expect(stemEnglish('glass')).toBe('glass');
    expect(stemEnglish('status')).toBe('status');
    expect(stemEnglish('fts5')).toBe('fts5');
    expect(stemEnglish('react')).toBe('react');
  });

  it('停用词、标点与碎片被过滤，空输入返回空', () => {
    expect(isStopword('的')).toBe(true);
    expect(isStopword('the')).toBe(true);
    expect(isStopword('量子')).toBe(false);
    expect(ZH_STOPWORDS.size).toBeGreaterThan(20);
    expect(EN_STOPWORDS.size).toBeGreaterThan(20);
    expect(segmentTerms('')).toEqual([]);
    expect(segment('，。！？  \n')).toBe('');
    expect(segmentQuery('量子 量子 计算')).toEqual(['量子', '计算']);
    expect(buildMatchQuery([])).toBe('');
  });

  it('查询词被包成 FTS5 字面量，引号与 OR 关键字不会注入', () => {
    expect(buildMatchQuery(['react', 'fts5'])).toBe('"react" OR "fts5"');
    expect(buildMatchQuery(['a"b'])).toBe('"a""b"');
    expect(buildMatchQuery(['OR'])).toBe('"OR"');
  });

  it('分词版本是常量，schema 指纹依赖它', () => {
    expect(SEGMENT_VERSION).toBeGreaterThanOrEqual(1);
  });
});

describe('ADR 0005：跨运行时分词一致性', () => {
  it('同一个 segment() 在 worker_threads 的 CJS bundle 里输出完全一致', async () => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'zz-segment-'));
    try {
      const bundle = path.join(work, 'segment.cjs');
      await esbuild.build({
        entryPoints: [path.join(root, 'packages/index/src/segment.ts')],
        outfile: bundle,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        logLevel: 'silent',
      });
      const probe = path.join(work, 'probe.cjs');
      const { writeFileSync } = await import('node:fs');
      writeFileSync(
        probe,
        [
          "const { parentPort } = require('node:worker_threads');",
          `const { segment } = require(${JSON.stringify(bundle)});`,
          `parentPort.postMessage(${JSON.stringify(SAMPLES)}.map(segment));`,
          '',
        ].join('\n'),
      );
      const workerResult = await new Promise<string[]>((resolve, reject) => {
        const worker = new Worker(probe);
        worker.once('message', (message: string[]) => resolve(message));
        worker.once('error', reject);
      });
      expect(workerResult).toEqual(SAMPLES.map(segment));
      expect(workerResult).toHaveLength(12);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
