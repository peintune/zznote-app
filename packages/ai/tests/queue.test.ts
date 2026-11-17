/**
 * 任务队列（AI-01）。
 *
 * 队列的核心不是「能排队」，而是三条容易被忽略的约束：
 * 并发上限真的生效、后台任务不挡交互任务、取消能真的中断请求。
 * 这三条错了，用户看到的就是「点了没反应」或「等待队列无限增长」。
 */

import { describe, expect, it } from 'vitest';

import {
  AiQueue,
  MAX_QUEUED,
  MAX_RUNNING,
  type GenerateOptions,
  type GenerateResult,
} from '../src/index';

/** 一个可控的假 provider：记录调用顺序，并允许外部决定何时完成。 */
function controlledProvider(): {
  provider: (options: GenerateOptions) => Promise<GenerateResult>;
  calls: string[];
  release: (id: string) => void;
  active: () => number;
} {
  const calls: string[] = [];
  const waiting = new Map<string, () => void>();
  let active = 0;

  const provider = (options: GenerateOptions): Promise<GenerateResult> => {
    const id = options.prompt ?? '';
    calls.push(id);
    active += 1;
    return new Promise<GenerateResult>((resolve, reject) => {
      waiting.set(id, () => {
        active -= 1;
        resolve({ text: id, toolCalls: [], incomplete: false, usage: null });
      });
      options.signal?.addEventListener('abort', () => {
        active -= 1;
        reject(new Error('aborted'));
      });
    });
  };

  return {
    provider,
    calls,
    release: (id) => waiting.get(id)?.(),
    active: () => active,
  };
}

function options(prompt: string): GenerateOptions {
  return {
    service: { endpoint: 'https://x.example.com', model: 'm', stream: false, timeout: 30 },
    prompt,
  };
}

/** 等到下一个微任务批次，让 drain 有机会推进。 */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('并发与排队上限', () => {
  it('同时最多跑 MAX_RUNNING 个', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    for (let index = 0; index < 5; index += 1) void queue.submit(options(`t${index}`));

    await tick();
    expect(fake.active()).toBe(MAX_RUNNING);
    expect(queue.status().queued).toBe(3);
  });

  it('排队满时立刻失败而不是无限堆', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    // 先占满运行位与队列。
    for (let index = 0; index < MAX_RUNNING + MAX_QUEUED; index += 1) {
      void queue.submit(options(`t${index}`));
    }
    const overflow = queue.submit(options('overflow'));
    const outcome = await overflow.outcome;
    expect(outcome.status).toBe('failed');
    expect((outcome as { error: string }).error).toContain('排队');
  });

  it('完成一个就补上一个', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    void queue.submit(options('a'));
    void queue.submit(options('b'));
    void queue.submit(options('c'));
    await tick();
    expect(queue.status().queued).toBe(1);

    fake.release('a');
    await tick();
    expect(fake.calls).toContain('c');
    expect(queue.status().queued).toBe(0);
  });
});

describe('优先级', () => {
  it('后台任务不挡后来的交互任务', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);

    // 占满两个运行位。
    void queue.submit(options('running-1'));
    void queue.submit(options('running-2'));
    await tick();

    // 先排两个后台，再排一个交互。
    void queue.submit(options('bg-1'), { priority: 'background' });
    void queue.submit(options('bg-2'), { priority: 'background' });
    void queue.submit(options('interactive'));

    fake.release('running-1');
    fake.release('running-2');
    await tick();

    // 交互任务必须先被取走——用户点了按钮却在等后台整理，不可接受。
    const started = fake.calls.filter((call) => call.startsWith('bg') || call === 'interactive');
    expect(started[0]).toBe('interactive');
  });

  it('同优先级内先来先服务', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    void queue.submit(options('r1'));
    void queue.submit(options('r2'));
    await tick();

    void queue.submit(options('first'));
    void queue.submit(options('second'));
    fake.release('r1');
    await tick();

    expect(fake.calls).toContain('first');
    expect(fake.calls).not.toContain('second');
  });
});

describe('取消', () => {
  it('排队中的任务可以取消并直接出队', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    void queue.submit(options('r1'));
    void queue.submit(options('r2'));
    await tick();

    const { id, outcome } = queue.submit(options('waiting'));
    expect(queue.cancel(id)).toBe(true);
    expect((await outcome).status).toBe('cancelled');
    expect(queue.status().queued).toBe(0);
  });

  it('运行中的任务取消会 abort 请求', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    const { id, outcome } = queue.submit(options('long'));
    await tick();

    // 运行中的任务也必须能被取消：只是出队而不 abort，请求会继续跑。
    expect(queue.cancel(id)).toBe(true);
    expect((await outcome).status).toBe('cancelled');
  });

  it('cancelAll 清空队列', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    for (let index = 0; index < 4; index += 1) void queue.submit(options(`t${index}`));
    await tick();
    queue.cancelAll();
    expect(queue.status().queued).toBe(0);
  });
});

describe('关闭', () => {
  it('关闭后拒绝新任务', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    queue.close();
    const outcome = await queue.submit(options('late')).outcome;
    expect(outcome.status).toBe('failed');
    expect((outcome as { error: string }).error).toContain('关闭');
  });
});

describe('外部 signal 联动', () => {
  it('调用方自己的 signal 取消也能中断', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    const controller = new AbortController();
    const { outcome } = queue.submit({ ...options('external'), signal: controller.signal });
    await tick();
    controller.abort();
    expect((await outcome).status).toBe('cancelled');
  });

  it('已 abort 的 signal 提交后立刻取消', async () => {
    const fake = controlledProvider();
    const queue = new AiQueue(fake.provider);
    const controller = new AbortController();
    controller.abort();
    const { outcome } = queue.submit({ ...options('already'), signal: controller.signal });
    expect((await outcome).status).toBe('cancelled');
    expect(fake.calls).not.toContain('already');
  });
});

describe('失败处理', () => {
  it('provider 抛错转成 failed 且只透 message', async () => {
    const queue = new AiQueue(async () => {
      throw new Error('模型不存在');
    });
    const outcome = await queue.submit(options('x')).outcome;
    expect(outcome.status).toBe('failed');
    expect((outcome as { error: string }).error).toBe('模型不存在');
  });

  it('失败不阻塞后续任务', async () => {
    let count = 0;
    const queue = new AiQueue(async (options_) => {
      count += 1;
      if (options_.prompt === 'bad') throw new Error('boom');
      return { text: options_.prompt ?? '', toolCalls: [], incomplete: false, usage: null };
    });
    void queue.submit(options('bad'));
    const good = await queue.submit(options('good')).outcome;
    await tick();
    expect(good.status).toBe('done');
    expect(count).toBeGreaterThanOrEqual(2);
  });
});
