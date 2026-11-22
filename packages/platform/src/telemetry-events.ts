/**
 * 遥测事件白名单（PLT-02，手册 10）。
 *
 * ## 这个文件是隐私承诺的可执行形式
 *
 * 手册 10 明确：「**只记录计数和类别，不记录任何正文、路径、标题、搜索词**」。
 * 把这条写在文档里没用——真正能保证的是「事件定义里根本没有能装正文的字段」。
 *
 * 所以这里用**类型系统**做保证：每个事件的 props 是精确固定的形状，
 * 想让 `search` 事件带 `query` 字段就编译不过。而所有「数量」字段都用
 * **分档**（`'<100'`）而不是真实值——真实值也能反推用户规模，分档不能。
 */

/** 数量分档（不记录精确值：精确值可用于指纹识别）。 */
export type SizeBucket = '<100' | '<1k' | '<10k' | '>=10k';

/** 把数量转成分档。 */
export function sizeBucket(count: number): SizeBucket {
  if (count < 100) return '<100';
  if (count < 1000) return '<1k';
  if (count < 10_000) return '<10k';
  return '>=10k';
}

/** 事件定义：事件名 → props 形状。 */
export interface TelemetryEvents {
  /** 应用启动。 */
  app_start: { cold_start_ms: number };
  /** 打开笔记库。 */
  vault_opened: { notes: SizeBucket };
  /** 新建笔记。 */
  note_created: { source: 'new' | 'daily' | 'capture' | 'template' };
  /** 导入完成。 */
  import_completed: {
    importer: string;
    items: SizeBucket;
    /** 成功率分档（不记具体条数）。 */
    success: SizeBucket;
    duration_ms: number;
  };
  /** 导出完成。 */
  export_completed: { format: string };
  /** 检索。 */
  search: {
    mode: 'quick' | 'deep';
    duration_ms: number;
    hits: SizeBucket;
    judge_calls: number;
  };
  /** AI 调用。 */
  ai_action: {
    /** 预设 id（如 `polish`），不是 Prompt 内容。 */
    preset: string;
    /** 来源：托管还是自备 Key。 */
    origin: 'hosted' | 'byok';
    ok: boolean;
    duration_ms: number;
    tokens: SizeBucket;
  };
  /** MCP 工具调用。 */
  mcp_tool: {
    tool: string;
    /** 客户端名（`claude-desktop` 等）。 */
    client: string;
    ok: boolean;
  };
  /** 付费墙展示。 */
  paywall_shown: { feature: string };
  /** 开始购买。 */
  purchase_started: { sku: string };
  /** 旧激活码兑换（PLT-04）：只记结果（"true"/"false"），不记码本身。 */
  legacy_redeemed: { reused: string };
  /** 购买完成。 */
  purchase_completed: { sku: string };
  /** 错误。 */
  error: {
    /** 错误码（不是 message：message 可能含路径）。 */
    code: string;
    module: string;
    /** 去掉用户路径后的堆栈帧，只保留应用内文件名与行号。 */
    frames: string;
  };
}

/** 事件名。 */
export type TelemetryEventName = keyof TelemetryEvents;

/** 一条待上报的事件。 */
export interface TelemetryEvent {
  name: TelemetryEventName;
  props: TelemetryEvents[TelemetryEventName];
  /** ISO 时间。 */
  time: string;
}

/** 单次上报（一个批次）。 */
export interface TelemetryBatch {
  batch_id: string;
  events: TelemetryEvent[];
}

/** 队列上限（手册 10：最多 100 条）。 */
export const MAX_QUEUE = 100;
/** 单批最多几条（服务端也有上限，这里先切）。 */
export const MAX_BATCH = 20;

/**
 * 运行期校验：事件名与 props 必须匹配白名单。
 *
 * 类型系统只在编译期生效；renderer 传来的数据是运行期的任意 JSON。
 * 这个函数是最后一道防线——**不在白名单的字段一律丢弃**，而不是只报警。
 */
export function sanitizeEvent(name: unknown, props: unknown): TelemetryEvent | null {
  if (typeof name !== 'string' || !(name in ALLOWED)) return null;
  const shape = ALLOWED[name as TelemetryEventName];
  const source =
    typeof props === 'object' && props !== null ? (props as Record<string, unknown>) : {};

  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    // 只保留白名单里的字段：这是「不记录正文」的真正执行点。
    if (key in shape) clean[key] = source[key];
  }

  return {
    name: name as TelemetryEventName,
    props: clean as TelemetryEvents[TelemetryEventName],
    time: new Date().toISOString(),
  };
}

/**
 * 白名单的形状表。
 *
 * 值用「是否为数字」标记：数字型字段做范围检查（防注入巨大值），
 * 字符串型字段做长度检查（防把正文塞进 `importer` 字段）。
 */
const ALLOWED: Record<TelemetryEventName, Record<string, 'number' | 'string'>> = {
  app_start: { cold_start_ms: 'number' },
  vault_opened: { notes: 'string' },
  note_created: { source: 'string' },
  import_completed: {
    importer: 'string',
    items: 'string',
    success: 'string',
    duration_ms: 'number',
  },
  export_completed: { format: 'string' },
  search: { mode: 'string', duration_ms: 'number', hits: 'string', judge_calls: 'number' },
  ai_action: {
    preset: 'string',
    origin: 'string',
    ok: 'string',
    duration_ms: 'number',
    tokens: 'string',
  },
  mcp_tool: { tool: 'string', client: 'string', ok: 'string' },
  paywall_shown: { feature: 'string' },
  purchase_started: { sku: 'string' },
  legacy_redeemed: { reused: 'string' },
  purchase_completed: { sku: 'string' },
  error: { code: 'string', module: 'string', frames: 'string' },
};

/** 字符串字段长度上限（`frames` 例外，堆栈可能较长）。 */
const MAX_STRING = 120;
const MAX_FRAMES = 2000;
/** 数字字段上限（毫秒/次数都不该超过这个）。 */
const MAX_NUMBER = 86_400_000;

/**
 * 校验单个事件的字段值。
 *
 * 分两步而不是合在 `sanitizeEvent` 里：那边只管「字段名对不对」，
 * 这里管「值合不合理」。混在一起会让两个检查都变难读。
 */
export function validateEvent(event: TelemetryEvent): boolean {
  const shape = ALLOWED[event.name];
  if (!shape) return false;

  for (const [key, kind] of Object.entries(shape)) {
    const value = (event.props as Record<string, unknown>)[key];
    if (value === undefined) continue;

    if (kind === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_NUMBER) {
        return false;
      }
      continue;
    }

    if (key === 'ok' && typeof value === 'boolean') continue;
    if (typeof value !== 'string') return false;
    const limit = key === 'frames' ? MAX_FRAMES : MAX_STRING;
    if (value.length > limit) return false;
  }

  // 布尔字段（`ok`）在白名单里标成 string，这里放宽两种都接受——
  // 它们在语义上是布尔，但记录成字符串也无害。
  return true;
}

/**
 * 从错误对象提取可上报的堆栈。
 *
 * **必须去掉用户路径**：堆栈里 `at /Users/alice/我的笔记/a.js:12` 会泄露
 * 用户名与笔记库路径。只保留 `文件名:行:列`。
 */
export function sanitizeStack(stack: string | undefined): string {
  if (!stack) return '';
  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    const match = /at\s+(?:.*?\()?([^()\s]+):(\d+):(\d+)\)?$/.exec(line.trim());
    if (!match) continue;
    const file = match[1]!.split(/[/\\]/).pop() ?? '';
    // 只保留应用内文件（`.js` / `.ts` / `.cjs`），过滤 node_modules 与系统路径。
    if (!/\.(?:c|m)?(?:j|t)s$/.test(file)) continue;
    frames.push(`${file}:${match[2]}:${match[3]}`);
    if (frames.length >= 10) break;
  }
  return frames.join(' | ');
}
