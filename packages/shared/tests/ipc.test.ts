import { describe, expect, it } from 'vitest';

import {
  AI_ASK_EVENT_CHANNEL,
  AiAskEventSchema,
  IPC_CHANNELS,
  IpcContracts,
  ZZ_ERROR_CODES,
  ZzError,
} from '../src/index';

describe('IPC 契约', () => {
  it('登记的通道名与 key 一致', () => {
    for (const channel of IPC_CHANNELS) {
      expect(IpcContracts[channel].channel).toBe(channel);
    }
  });

  it('非法入参被拒绝：类型错误与多余字段', () => {
    expect(IpcContracts['app.echo'].input.safeParse({ message: 123 }).success).toBe(false);
    expect(IpcContracts['app.echo'].input.safeParse({ message: 'hi', extra: 1 }).success).toBe(
      false,
    );
    expect(IpcContracts['app.echo'].input.safeParse({ message: '' }).success).toBe(false);
  });

  it('合法入参与出参都通过校验', () => {
    expect(IpcContracts['app.echo'].input.safeParse({ message: 'hello' }).success).toBe(true);
    expect(IpcContracts['app.echo'].output.safeParse({ message: 'hello' }).success).toBe(true);
    expect(IpcContracts['app.getInfo'].input.safeParse({}).success).toBe(true);
  });

  it('ZzError 携带已登记的错误码', () => {
    const error = new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, 'invalid input');
    expect(error.toPayload()).toEqual({ code: 'ZZ_INVALID_INPUT', message: 'invalid input' });
    expect(error.name).toBe('ZzError');
  });
});

describe('ai.ask 出参契约（AI-10/AI-11）', () => {
  const timings = {
    totalMs: 1,
    retrieveMs: 1,
    judgeCalls: 0,
    judgeMs: 0,
    generateMs: null,
    firstTokenMs: null,
  };
  const valid = {
    mode: 'answer' as const,
    answer: '回答[1]',
    sources: [],
    trace: { degraded: false, hops: [{ hop: 0, terms: [], candidates: 1, added: 1 }] },
    degraded: false,
    timings,
    conversationId: null,
    messageId: null,
    rewritten: null,
  };
  const output = IpcContracts['ai.ask'].output;

  it('合法出参通过', () => {
    expect(output.safeParse(valid).success).toBe(true);
  });

  it('拒绝检索内部的审计字段：判定次数、图谱邻居不该流到渲染进程', () => {
    const leaky = {
      ...valid,
      trace: {
        degraded: false,
        hops: [{ hop: 0, terms: [], candidates: 1, added: 1, graphNeighbors: ['a.md'] }],
      },
    };
    expect(output.safeParse(leaky).success).toBe(false);
    expect(
      output.safeParse({ ...valid, trace: { ...valid.trace, question: '原文' } }).success,
    ).toBe(false);
  });

  it('timings 必填，且拒绝多余字段', () => {
    const without: Record<string, unknown> = { ...valid };
    delete without.timings;
    expect(output.safeParse(without).success).toBe(false);
    expect(output.safeParse({ ...valid, timings: { ...timings, secret: 1 } }).success).toBe(false);
  });

  it('耗时不能是负数或小数', () => {
    expect(output.safeParse({ ...valid, timings: { ...timings, totalMs: -1 } }).success).toBe(
      false,
    );
    expect(output.safeParse({ ...valid, timings: { ...timings, judgeMs: 1.5 } }).success).toBe(
      false,
    );
  });

  it('入参：requestId 可选但不能为空或超长，且不接受多余字段', () => {
    const input = IpcContracts['ai.ask'].input;
    expect(input.safeParse({ question: '问' }).success).toBe(true);
    expect(input.safeParse({ question: '问', requestId: 'r1' }).success).toBe(true);
    expect(input.safeParse({ question: '问', requestId: '' }).success).toBe(false);
    expect(input.safeParse({ question: '问', requestId: 'x'.repeat(65) }).success).toBe(false);
    expect(input.safeParse({ question: '问', extra: 1 }).success).toBe(false);
  });

  it('cancelAsk 入参必须有 requestId', () => {
    const input = IpcContracts['ai.cancelAsk'].input;
    expect(input.safeParse({ requestId: 'r1' }).success).toBe(true);
    expect(input.safeParse({}).success).toBe(false);
    expect(input.safeParse({ requestId: '' }).success).toBe(false);
  });
});

describe('ai.askProgress 事件契约（AI-11）', () => {
  it('文字与阶段事件通过，未知类型与多余字段被拒', () => {
    const ok = (value: unknown): boolean => AiAskEventSchema.safeParse(value).success;
    expect(ok({ type: 'text', requestId: 'r', text: '你好' })).toBe(true);
    expect(ok({ type: 'stage', requestId: 'r', stage: 'judge' })).toBe(true);
    expect(ok({ type: 'stage', requestId: 'r', stage: 'unknown' })).toBe(false);
    expect(ok({ type: 'other', requestId: 'r' })).toBe(false);
    expect(ok({ type: 'text', requestId: 'r', text: 'x', path: '笔记.md' })).toBe(false);
    expect(ok({ type: 'text', requestId: '', text: 'x' })).toBe(false);
  });

  it('事件载荷只有 requestId 与文字/阶段：路径、问题原文塞不进去（规则 13）', () => {
    const shape = Object.keys(
      AiAskEventSchema.options.find((option) => option.shape.type.value === 'text')!.shape,
    ).sort();
    expect(shape).toEqual(['requestId', 'text', 'type']);
  });

  it('事件通道不在 IpcContracts 里（它不是请求-响应，没有主进程 handler）', () => {
    expect(IPC_CHANNELS).not.toContain(AI_ASK_EVENT_CHANNEL as never);
  });
});
