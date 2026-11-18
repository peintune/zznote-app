/**
 * 一次提问的会话（AI-11）：编号、取消、推送、阶段计时。
 *
 * 用注入的 `emit` 数组代替 `webContents.send`，断言的是**推送了什么、什么时候不推**。
 * 计时用 vitest 的假时钟，避免真实等待。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AiAskEvent } from '@zznote/shared';

import { beginAsk, cancelAsk } from '../src/main/ask-session';

let events: AiAskEvent[];
const emit = (event: AiAskEvent): void => {
  events.push(event);
};

beforeEach(() => {
  events = [];
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('推送', () => {
  it('累计候选超过32条时仍推送后续跳的文件，并保留累计总数', () => {
    const session = beginAsk('recent-files', emit);
    session.retrieval({
      phase: 'candidate',
      hop: 0,
      paths: Array.from({ length: 40 }, (_, i) => `旧${i}.md`),
    });
    session.retrieval({ phase: 'candidate', hop: 1, paths: ['后续扩展.md'] });
    expect(events.at(-1)).toMatchObject({ paths: ['后续扩展.md'], total: 41, hop: 1 });
    session.finish();
  });
  it('文件进度去重且最多携带32条，保留实际总数，取消后不再推', () => {
    const session = beginAsk('files', emit);
    const paths = Array.from({ length: 40 }, (_, i) => `笔记${i}.md`);
    session.retrieval({ phase: 'candidate', hop: 0, paths: [...paths, paths[0]!] });
    session.retrieval({ phase: 'selected', hop: 1, paths: ['笔记2.md'] });
    expect(events[0]).toMatchObject({ type: 'retrieval', total: 40 });
    const first = events[0];
    expect(first?.type === 'retrieval' && first.paths.length).toBe(32);
    expect(events[1]).toMatchObject({ phase: 'selected', paths: ['笔记2.md'], total: 1 });
    cancelAsk('files');
    session.retrieval({ phase: 'candidate', hop: 2, paths: ['迟到.md'] });
    expect(events).toHaveLength(2);
    session.finish();
  });
  it('阶段与文字都带 requestId', () => {
    const session = beginAsk('r1', emit);
    session.stage('retrieve');
    session.stage('generate');
    session.text('你好');
    session.finish();

    expect(events).toEqual([
      { type: 'stage', requestId: 'r1', stage: 'retrieve' },
      { type: 'stage', requestId: 'r1', stage: 'generate' },
      { type: 'text', requestId: 'r1', text: '你好' },
    ]);
  });

  it('没有 requestId 时不推送（旧调用方仍是普通请求-响应）', () => {
    const session = beginAsk(undefined, emit);
    session.stage('retrieve');
    session.text('文字');
    session.finish();
    expect(events).toEqual([]);
  });

  it('空文字不推送，也不算首字', () => {
    const session = beginAsk('r2', emit);
    session.text('');
    expect(events).toEqual([]);
    expect(session.finish().firstTokenMs).toBeNull();
  });

  it('事件载荷里没有问题原文与路径（规则 13）', () => {
    const session = beginAsk('r3', emit);
    session.stage('retrieve');
    session.text('回答');
    session.finish();
    const raw = JSON.stringify(events);
    expect(Object.keys(events[0]!).sort()).toEqual(['requestId', 'stage', 'type']);
    expect(raw).not.toContain('.md');
  });
});

describe('取消', () => {
  it('拒绝同名的进行中请求，旧请求仍可取消', () => {
    const first = beginAsk('duplicate-request', emit);
    try {
      expect(() => beginAsk('duplicate-request', emit)).toThrow();
      expect(cancelAsk('duplicate-request')).toBe(true);
      expect(first.signal.aborted).toBe(true);
    } finally {
      first.finish();
    }
  });
  it('cancelAsk 触发 signal，并返回 found', () => {
    const session = beginAsk('c1', emit);
    expect(session.signal.aborted).toBe(false);
    expect(cancelAsk('c1')).toBe(true);
    expect(session.signal.aborted).toBe(true);
    session.finish();
  });

  it('取消后晚到的文字不再推送', () => {
    const session = beginAsk('c2', emit);
    session.text('前半');
    cancelAsk('c2');
    session.text('前半后半'); // 底层请求还没完全停下，晚到的增量
    session.stage('generate');
    session.finish();

    expect(events).toEqual([{ type: 'text', requestId: 'c2', text: '前半' }]);
  });

  it('找不到（已结束或编号不对）返回 false，不抛错', () => {
    expect(cancelAsk('不存在')).toBe(false);
    const session = beginAsk('c3', emit);
    session.finish();
    // 结束后登记已清掉：「点取消的瞬间回答恰好完成」是正常竞态。
    expect(cancelAsk('c3')).toBe(false);
  });

  it('两次提问互不影响：取消 A 不会取消 B', () => {
    const a = beginAsk('A', emit);
    const b = beginAsk('B', emit);
    cancelAsk('A');
    expect(a.signal.aborted).toBe(true);
    expect(b.signal.aborted).toBe(false);
    a.finish();
    b.finish();
  });

  it('finish 重复调用是安全的', () => {
    const session = beginAsk('c4', emit);
    session.finish();
    expect(() => session.finish()).not.toThrow();
  });
});

describe('阶段耗时', () => {
  it('追问改写的模型等待不算作本地检索', async () => {
    const session = beginAsk('rewrite-timing', emit);
    await session.trackRewrite(async () => {
      vi.advanceTimersByTime(800);
    });
    vi.advanceTimersByTime(25);
    const timings = session.finish();
    expect(timings.totalMs).toBe(825);
    expect(timings.retrieveMs).toBe(25);
    expect(timings.judgeCalls).toBe(0);
  });
  it('本地检索、判定、生成分开记录，检索耗时不含等模型的时间', async () => {
    const session = beginAsk('t1', emit);
    session.stage('retrieve');
    vi.advanceTimersByTime(30); // 本地 BM25 30ms

    const first = session.trackJudge(async () => {
      vi.advanceTimersByTime(2000); // 第一次判定 2s
    });
    await first;
    vi.advanceTimersByTime(20); // 本地扩展词 20ms
    await session.trackJudge(async () => {
      vi.advanceTimersByTime(1500); // 第二次判定 1.5s
    });

    session.stage('generate');
    vi.advanceTimersByTime(800);
    session.text('首'); // 生成开始 0.8s 后出第一个字
    vi.advanceTimersByTime(1200);

    const timings = session.finish();
    expect(timings.judgeCalls).toBe(2);
    expect(timings.judgeMs).toBe(3500);
    // 这是 AI-11 要让用户看见的关键数字：「检索」只有 50ms，慢的是判定。
    expect(timings.retrieveMs).toBe(50);
    expect(timings.generateMs).toBe(2000);
    expect(timings.firstTokenMs).toBe(30 + 3500 + 20 + 800); // 从提问开始算
    expect(timings.totalMs).toBe(50 + 3500 + 2000);
  });

  it('判定调用抛错时耗时与次数照样记录，并把错误原样抛出', async () => {
    const session = beginAsk('t1b', emit);
    session.stage('retrieve');
    const failure = new Error('判定服务挂了');
    await expect(
      session.trackJudge(async () => {
        vi.advanceTimersByTime(700);
        throw failure;
      }),
    ).rejects.toBe(failure);

    const timings = session.finish();
    expect(timings.judgeCalls).toBe(1);
    expect(timings.judgeMs).toBe(700);
  });

  it('判定前后各推一次阶段：judge 开始，判定结束回到 retrieve', async () => {
    const session = beginAsk('t1c', emit);
    session.stage('retrieve');
    await session.trackJudge(async () => undefined);
    session.finish();
    expect(events.map((event) => (event.type === 'stage' ? event.stage : event.type))).toEqual([
      'retrieve',
      'judge',
      'retrieve',
    ]);
  });

  it('只检索（search 档）：没有判定、生成与首字', () => {
    const session = beginAsk('t2', emit);
    session.stage('retrieve');
    vi.advanceTimersByTime(40);
    const timings = session.finish();

    expect(timings.retrieveMs).toBe(40);
    expect(timings.judgeMs).toBe(0);
    expect(timings.generateMs).toBeNull();
    expect(timings.firstTokenMs).toBeNull();
    expect(timings.judgeCalls).toBe(0);
  });

  it('检索阶段失败（没进入生成）：检索耗时算到失败那一刻', () => {
    const session = beginAsk('t3', emit);
    session.stage('retrieve');
    vi.advanceTimersByTime(1500);
    const timings = session.finish();
    expect(timings.retrieveMs).toBe(1500);
    expect(timings.generateMs).toBeNull();
  });

  it('没有 requestId 时 trackJudge 仍计次计时，只是不推送', async () => {
    const session = beginAsk(undefined, emit);
    await session.trackJudge(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(events).toEqual([]);
    expect(session.finish().judgeMs).toBe(300);
  });
});
