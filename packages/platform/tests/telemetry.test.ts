/**
 * 遥测白名单与上报队列（PLT-02）。
 *
 * 隐私承诺的可执行形式，所以测试重点是**不该记的一律记不下来**：
 * 正文、路径、搜索词塞进 props 必须被丢弃，而不是只报警。
 */

import { describe, expect, it } from 'vitest';

import {
  MAX_QUEUE,
  Telemetry,
  createFileStore,
  sanitizeEvent,
  sanitizeStack,
  sizeBucket,
  validateEvent,
  type TelemetryBatch,
  type TelemetryEvent,
} from '../src/index';

/** 内存存储。 */
function memoryStore(initial?: { installationId: string; queue: TelemetryEvent[] }) {
  let state = initial ?? { installationId: 'install-1', queue: [] as TelemetryEvent[] };
  return {
    load: () => state,
    save: (next: typeof state) => {
      state = next;
    },
    peek: () => state,
  };
}

/** 记录发送内容的发送器。 */
function recordingSender(outcome: 'ok' | 'fail' = 'ok') {
  const batches: TelemetryBatch[] = [];
  return {
    batches,
    sender: async (batch: TelemetryBatch) => {
      batches.push(batch);
      if (outcome === 'fail') throw new Error('network');
    },
  };
}

describe('白名单：不该记的记不下来', () => {
  it('白名单外的字段被丢弃', () => {
    // 关键测试：把正文塞进 search 事件，必须被丢掉。
    const event = sanitizeEvent('search', {
      mode: 'quick',
      duration_ms: 12,
      hits: '<100',
      judge_calls: 0,
      // 以下都是「不该记」的，必须被丢弃。
      query: '我的银行卡密码',
      path: '/Users/alice/私密笔记/a.md',
      content: '笔记正文',
    });
    expect(event).not.toBeNull();
    expect(event!.props).toEqual({
      mode: 'quick',
      duration_ms: 12,
      hits: '<100',
      judge_calls: 0,
    });
  });

  it('未知事件名返回 null', () => {
    expect(sanitizeEvent('note_content', { text: '正文' })).toBeNull();
    expect(sanitizeEvent('', {})).toBeNull();
  });

  it('数量用分档而不是精确值', () => {
    expect(sizeBucket(0)).toBe('<100');
    expect(sizeBucket(99)).toBe('<100');
    expect(sizeBucket(100)).toBe('<1k');
    expect(sizeBucket(999)).toBe('<1k');
    expect(sizeBucket(1000)).toBe('<10k');
    expect(sizeBucket(10_000)).toBe('>=10k');
  });
});

describe('字段值校验', () => {
  it('字符串过长被拒绝（防把正文塞进 importer 字段）', () => {
    const event = sanitizeEvent('export_completed', { format: 'x'.repeat(200) })!;
    expect(validateEvent(event)).toBe(false);
  });

  it('数字越界被拒绝', () => {
    const event = sanitizeEvent('search', {
      mode: 'quick',
      duration_ms: 1e12,
      hits: '<100',
      judge_calls: 0,
    })!;
    expect(validateEvent(event)).toBe(false);
  });

  it('负数被拒绝', () => {
    const event = sanitizeEvent('app_start', { cold_start_ms: -5 })!;
    expect(validateEvent(event)).toBe(false);
  });

  it('合法事件通过', () => {
    const event = sanitizeEvent('import_completed', {
      importer: 'markdown',
      items: '<100',
      success: '<100',
      duration_ms: 1234,
    })!;
    expect(validateEvent(event)).toBe(true);
  });
});

describe('堆栈脱敏', () => {
  it('去掉用户路径只留文件名与行号', () => {
    const stack = [
      'Error: boom',
      '    at foo (/Users/alice/我的笔记库/.zznote/app.js:12:5)',
      '    at bar (/Applications/知周.app/Contents/Resources/app.asar/main.cjs:88:3)',
      '    at Object.<anonymous> (/usr/lib/node_modules/x/lib/y.js:1:1)',
    ].join('\n');
    const result = sanitizeStack(stack);
    // 不能含用户路径。
    expect(result).not.toContain('/Users/alice');
    expect(result).not.toContain('我的笔记库');
    expect(result).toContain('app.js:12:5');
    expect(result).toContain('main.cjs:88:3');
  });

  it('最多保留 10 帧', () => {
    const stack = Array.from({ length: 30 }, (_, index) => `    at f (/x/app.js:${index}:1)`).join(
      '\n',
    );
    expect(sanitizeStack(stack).split(' | ')).toHaveLength(10);
  });

  it('空堆栈返回空串', () => {
    expect(sanitizeStack(undefined)).toBe('');
    expect(sanitizeStack('')).toBe('');
  });
});

describe('队列行为', () => {
  it('默认关闭：不记录任何事件', () => {
    const store = memoryStore();
    const telemetry = new Telemetry({
      store,
      sender: recordingSender().sender,
      appVersion: '1.0.0',
    });
    telemetry.record('app_start', { cold_start_ms: 100 });
    expect(telemetry.status().queued).toBe(0);
  });

  it('开启后记录并排队', () => {
    const store = memoryStore();
    const telemetry = new Telemetry({
      store,
      sender: recordingSender().sender,
      appVersion: '1.0.0',
      enabled: true,
      // 不自动 flush，方便断言队列。
      schedule: () => 1,
      cancel: () => undefined,
    });
    telemetry.record('app_start', { cold_start_ms: 100 });
    expect(telemetry.status().queued).toBe(1);
  });

  it('超过上限丢最旧的', () => {
    const store = memoryStore();
    const telemetry = new Telemetry({
      store,
      sender: recordingSender().sender,
      appVersion: '1.0.0',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
    });
    for (let index = 0; index < MAX_QUEUE + 20; index += 1) {
      telemetry.record('app_start', { cold_start_ms: index });
    }
    expect(telemetry.status().queued).toBe(MAX_QUEUE);
  });

  it('关闭遥测时清空队列**并落盘**', () => {
    const store = memoryStore();
    const telemetry = new Telemetry({
      store,
      sender: recordingSender().sender,
      appVersion: '1.0.0',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
    });
    telemetry.record('app_start', { cold_start_ms: 1 });
    telemetry.record('app_start', { cold_start_ms: 2 });
    expect(store.peek().queue).toHaveLength(2);

    telemetry.setEnabled(false);
    expect(telemetry.status().queued).toBe(0);
    // 落盘是必须的：否则下次启动会把已清掉的队列从磁盘读回来。
    expect(store.peek().queue).toHaveLength(0);
  });

  it('flush 成功后才删队列', async () => {
    const store = memoryStore();
    const recorder = recordingSender();
    const telemetry = new Telemetry({
      store,
      sender: recorder.sender,
      appVersion: '1.0.0',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
    });
    telemetry.record('app_start', { cold_start_ms: 1 });
    await telemetry.flush();
    expect(recorder.batches).toHaveLength(1);
    expect(telemetry.status().queued).toBe(0);
  });

  it('flush 失败时保留队列', async () => {
    const store = memoryStore();
    const recorder = recordingSender('fail');
    const telemetry = new Telemetry({
      store,
      sender: recorder.sender,
      appVersion: '1.0.0',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
    });
    telemetry.record('app_start', { cold_start_ms: 1 });
    await telemetry.flush();
    // 失败不能丢事件，否则离线期间的数据全没了。
    expect(telemetry.status().queued).toBe(1);
  });

  it('失败批次重试期间队列溢出仍保持批次内容与幂等键不变', async () => {
    const batches: TelemetryBatch[] = [];
    const telemetry = new Telemetry({
      store: memoryStore(),
      appVersion: 'test',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
      sender: async (batch) => {
        batches.push(batch);
        throw new Error('lost ack');
      },
    });
    telemetry.record('app_start', { cold_start_ms: 1 });
    await telemetry.flush();
    for (let i = 0; i < MAX_QUEUE + 20; i++)
      telemetry.record('app_start', { cold_start_ms: i + 2 });
    expect(telemetry.status().queued).toBe(MAX_QUEUE);
    await telemetry.flush();
    expect(batches[1]).toEqual(batches[0]);
    telemetry.close();
  });

  it('批大小受 MAX_BATCH 限制', async () => {
    const store = memoryStore();
    const recorder = recordingSender();
    const telemetry = new Telemetry({
      store,
      sender: recorder.sender,
      appVersion: '1.0.0',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
    });
    for (let index = 0; index < 50; index += 1) {
      telemetry.record('app_start', { cold_start_ms: index });
    }
    await telemetry.flush();
    expect(recorder.batches[0]!.events.length).toBeLessThanOrEqual(20);
  });
});

describe('从磁盘恢复', () => {
  it('只恢复白名单合法的事件', () => {
    const store = memoryStore({
      installationId: 'install-1',
      queue: [
        // 合法。
        { name: 'app_start', props: { cold_start_ms: 1 }, time: new Date().toISOString() },
        // 非法事件名。
        { name: 'note_content', props: { text: '正文' }, time: new Date().toISOString() },
        // 时间不可解析。
        { name: 'app_start', props: { cold_start_ms: 1 }, time: 'not-a-date' },
        // 字段值越界。
        { name: 'app_start', props: { cold_start_ms: 1e12 }, time: new Date().toISOString() },
      ] as TelemetryEvent[],
    });

    const telemetry = new Telemetry({
      store,
      sender: recordingSender().sender,
      appVersion: '1.0.0',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
    });
    // 只有第一条能活下来。
    expect(telemetry.status().queued).toBe(1);
  });

  it('恢复合法事件时重建白名单，不能把磁盘额外私有字段上传', async () => {
    const recorder = recordingSender();
    const telemetry = new Telemetry({
      store: memoryStore({
        installationId: 'id',
        queue: [
          {
            name: 'app_start',
            props: { cold_start_ms: 1, query: 'private query', path: '/private/note' },
            time: new Date().toISOString(),
          },
        ] as unknown as TelemetryEvent[],
      }),
      sender: recorder.sender,
      appVersion: 'test',
      enabled: true,
      schedule: () => 1,
      cancel: () => undefined,
    });
    await telemetry.flush();
    expect(recorder.batches[0]?.events[0]?.props).toEqual({ cold_start_ms: 1 });
    telemetry.close();
  });

  it('安装 UUID 被沿用（不每次生成新的）', () => {
    const store = memoryStore({ installationId: 'stable-id', queue: [] });
    const telemetry = new Telemetry({
      store,
      sender: recordingSender().sender,
      appVersion: '1.0.0',
    });
    expect(telemetry.status().installationId).toBe('stable-id');
  });
});

describe('文件存储', () => {
  it('坏文件不抛错（不能打挂启动路径）', () => {
    const store = createFileStore(
      () => '{ broken json',
      () => undefined,
    );
    expect(store.load()).toEqual({ installationId: '', queue: [] });
  });

  it('往返正确', () => {
    let content = '';
    const store = createFileStore(
      () => content,
      (value) => {
        content = value;
      },
    );
    store.save({ installationId: 'id-1', queue: [] });
    expect(store.load()).toEqual({ installationId: 'id-1', queue: [] });
  });
});

it('AI 与 MCP 的布尔成功标记可以通过白名单校验', () => {
  for (const name of ['ai_action', 'mcp_tool'] as const) {
    expect(validateEvent(sanitizeEvent(name, { ok: true })!)).toBe(true);
    expect(validateEvent(sanitizeEvent(name, { ok: false })!)).toBe(true);
    expect(validateEvent(sanitizeEvent(name, { ok: { private: 'content' } })!)).toBe(false);
  }
});
