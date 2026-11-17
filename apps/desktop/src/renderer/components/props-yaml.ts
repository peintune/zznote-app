/**
 * 属性面板的 YAML 单行编辑（ED-05）。
 *
 * 抽成独立模块而不是留在 `AppPanel.vue` 里：这是唯一一块**会改写用户文件**的逻辑，
 * 必须能脱离 Vue 单测（`---` 边界、CRLF、空值删除、逗号变数组、字段名里的正则字符）。
 */

/**
 * 在 YAML 文本里替换或追加一个字段。
 *
 * 只处理「单行标量」——属性面板本来就只编辑这种。已有的嵌套结构（对象、
 * 多行数组、块标量）在这里会被当作普通值覆盖，所以调用方只应传入
 * 面板里展示过的字段（那些一定是标量或标量数组）。
 *
 * @param yamlText 不含 `---` 的 YAML 正文
 * @param key 字段名
 * @param value 输入框里的值；空串表示**删除**该字段
 */
export function replaceYamlField(yamlText: string, key: string, value: string): string {
  const trimmedKey = key.trim();
  if (trimmedKey === '') return yamlText;

  const eol = yamlText.includes('\r\n') ? '\r\n' : '\n';
  const lines = yamlText.split(/\r?\n/);

  // 找字段所在行（只看顶层键：以非空白开头）。
  const index = lines.findIndex((line) => {
    const match = /^([^\s#][^:]*?)\s*:/.exec(line);
    return match !== null && match[1] === trimmedKey;
  });

  if (value.trim() === '') {
    if (index < 0) return yamlText;
    // 删除整行；若下一行是它的续行（缩进），一并删掉——否则留下孤立的缩进块。
    let end = index + 1;
    while (
      end < lines.length &&
      /^[\s]/.test(lines[end] ?? '') &&
      (lines[end] ?? '').trim() !== ''
    ) {
      end += 1;
    }
    lines.splice(index, end - index);
    return lines.join(eol);
  }

  const literal = formatValue(value);
  if (index >= 0) {
    // 保留原有的冒号后空格风格不做了：统一成 `key: value`，这是绝大多数人的写法。
    lines[index] = `${trimmedKey}: ${literal}`;
    // 原来若是多行结构（缩进续行），一并清掉，否则会留下孤立缩进。
    const end = index + 1;
    while (end < lines.length && /^\s/.test(lines[end] ?? '') && (lines[end] ?? '').trim() !== '') {
      lines.splice(end, 1);
    }
    return lines.join(eol);
  }

  // 追加到末尾。先去掉行尾的换行，再统一补一个，避免出现空行或粘在一起。
  const body = lines.join(eol).replace(/\r?\n$/, '');
  return body === ''
    ? `${trimmedKey}: ${literal}${eol}`
    : `${body}${eol}${trimmedKey}: ${literal}${eol}`;
}

/**
 * 把输入框里的字符串格式化成 YAML 值。
 *
 * 逗号分隔 → 数组（Obsidian 的 `tags` 常这么写）；其余按字符串引号包起来。
 * **不猜类型**：`true`、`123` 一律当字符串——属性面板是文本输入框，
 * 用户输入 `007` 时期待的是字符串而不是数字 7。
 */
export function formatValue(value: string): string {
  const text = value.trim();
  // 逗号（含中文逗号）分隔视为数组，这是标签/别名的常见写法。
  if (/[,，]/.test(text)) {
    const items = text
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter((item) => item !== '');
    return `[${items.map((item) => JSON.stringify(item)).join(', ')}]`;
  }
  return JSON.stringify(text);
}

/**
 * 从 Markdown 全文里切出 frontmatter 的 YAML 正文与 body。
 *
 * 与 `core.parseFrontmatter` 的区别：这里不做 YAML 解析（属性面板已经有解析结果），
 * 只需要「边界在哪」，而且必须能**原样**拼回去。
 */
export function splitFrontmatter(text: string): { yamlText: string; body: string } {
  const opening = /^(\uFEFF?)(---[ \t]*\r?\n)/.exec(text);
  if (!opening) return { yamlText: '', body: text };

  const rest = text.slice(opening[0].length);
  const closing = /(?:^|\r?\n)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(rest);
  if (!closing) return { yamlText: '', body: text };

  /**
   * `closing.index` 指向**结束符前面那个换行**（正则的 `(?:^|\r?\n)` 会吃掉它）。
   * yamlText 要把它带上——否则拼回去时 `---` 会紧贴最后一行，变成
   * `title: 甲---` 这种坏文件。
   */
  const closingStart =
    closing.index + (closing[0].startsWith('\r\n') ? 2 : closing[0].startsWith('\n') ? 1 : 0);
  const yamlText = rest.slice(0, closingStart);
  const body = rest.slice(closing.index + closing[0].length);
  return { yamlText, body };
}
