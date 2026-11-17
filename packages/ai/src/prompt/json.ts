/**
 * 结构化输出的宽松解析（AI-03）。
 *
 * 结构化预设（判定、标签、摘要、归档）要求模型输出 JSON，但**模型几乎不会老实**：
 * 有的加 ```json 围栏，有的在前面加「好的，结果如下：」，有的在 JSON 后面补一段解释。
 * 直接 `JSON.parse` 的失败率高得没法用。
 *
 * 这里的做法是**从文本里找出第一个平衡的 JSON 值**：靠括号配对（正确处理字符串里的
 * 引号与转义），把它切出来再解析。这比正则可靠得多，也不要求格式完全规整。
 *
 * ## 为什么不重试
 *
 * 手册 07 提到「解析失败重试 1 次」（针对 judge）。重试放在调用层更合适（AI-01 的
 * 重试策略还没做），这里只负责「尽力解析」，解析不出就把原文带回去让上层决定。
 */

/** 解析失败的原文（调用方可展示或重试）。 */
export class JsonOutputError extends Error {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
    this.name = 'JsonOutputError';
  }
}

/**
 * 从文本里抽出第一个完整的 JSON 对象或数组。
 *
 * 返回 `null` 表示没找到。**括号配对时正确跳过字符串**——
 * 正文里出现 `}` 很常见（比如引用了代码片段），不跳过就会切在错误的位置。
 */
export function extractJson(text: string): string | null {
  const start = findStart(text);
  if (start < 0) return null;

  const open = text[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index]!;

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

/** 找第一个 `{` 或 `[`（JSON 只可能是这两种起始）。 */
function findStart(text: string): number {
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '{' || char === '[') return index;
  }
  return -1;
}

/**
 * 解析 JSON 输出。
 *
 * 找不到或解析失败都抛 `JsonOutputError`，并带上原文——
 * 上层可以拿去做一次带「请只输出 JSON」的重试，或直接展示让用户看到模型到底说了什么。
 */
export function parseJsonOutput(text: string): unknown {
  const sliced = extractJson(text);
  if (!sliced) {
    throw new JsonOutputError('模型没有输出 JSON', text);
  }
  try {
    return JSON.parse(sliced);
  } catch (error) {
    throw new JsonOutputError(`JSON 解析失败：${(error as Error).message}`, text);
  }
}

/**
 * 按 schema 做**宽松**字段检查。
 *
 * 只检查：必需字段是否存在、类型是否大致对得上、枚举值是否合法。
 * 不做完整 JSON Schema 校验（那要引校验库，且模型输出常带多余字段，
 * 严格校验会让「基本能用」的结果也被拒掉）。
 *
 * 返回问题清单（空数组表示通过）。
 */
export function checkShape(value: unknown, schema: Record<string, unknown>, path = '$'): string[] {
  const problems: string[] = [];
  // 数组也要当作「不是对象」拒掉：`typeof [] === 'object'`，
  // 不显式排除的话模型返回 `[...]` 时会一路走进字段检查、报一堆无关的缺字段错误。
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [`${path}：期望对象，实际 ${describe(value)}`];
  }

  const required = schema.required;
  if (Array.isArray(required)) {
    for (const key of required) {
      if (!(key in (value as Record<string, unknown>)))
        problems.push(`${path}.${String(key)}：缺少必需字段`);
    }
  }

  const properties = schema.properties;
  if (typeof properties === 'object' && properties !== null) {
    for (const [key, child] of Object.entries(
      properties as Record<string, Record<string, unknown>>,
    )) {
      const actual = (value as Record<string, unknown>)[key];
      if (actual === undefined) continue;
      if (child.enum && Array.isArray(child.enum) && !child.enum.includes(actual)) {
        problems.push(`${path}.${key}：值 ${String(actual)} 不在 ${child.enum.join('/')} 中`);
      }
      const expected = child.type;
      if (expected === 'array' && !Array.isArray(actual)) {
        problems.push(`${path}.${key}：期望数组，实际 ${describe(actual)}`);
      }
      if (expected === 'number' && typeof actual !== 'number') {
        problems.push(`${path}.${key}：期望数字，实际 ${describe(actual)}`);
      }
      if (expected === 'boolean' && typeof actual !== 'boolean') {
        problems.push(`${path}.${key}：期望布尔，实际 ${describe(actual)}`);
      }
      if (expected === 'string' && typeof actual !== 'string') {
        problems.push(`${path}.${key}：期望字符串，实际 ${describe(actual)}`);
      }
      // 数组元素：只检查 item 是对象且有 required 的情况（递归一层就够）。
      if (expected === 'array' && Array.isArray(actual) && child.items) {
        const itemSchema = child.items as Record<string, unknown>;
        actual.forEach((entry, index) => {
          if (itemSchema.type === 'object') {
            problems.push(...checkShape(entry, itemSchema, `${path}.${key}[${index}]`));
          }
        });
      }
    }
  }
  return problems;
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
