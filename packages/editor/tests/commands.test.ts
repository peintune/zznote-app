/**
 * 命令注册表测试（ED-04）。
 *
 * 重点是「斜杠菜单能不能找到对的命令」——这是用户输入 `/` 后唯一的反馈来源。
 */

import { describe, expect, it, vi } from 'vitest';

import {
  COMMANDS,
  filterCommands,
  groupCommands,
  GROUP_LABELS,
  type CommandRunner,
  type EditorCommand,
} from '../src/commands';

/** 造一个记录调用的假 runner。 */
function fakeRunner(): { runner: CommandRunner; calls: string[] } {
  const calls: string[] = [];
  const chain: CommandRunner = new Proxy({} as CommandRunner, {
    get(_target, prop: string) {
      return (...args: unknown[]) => {
        calls.push(args.length > 0 ? `${prop}(${JSON.stringify(args[0])})` : prop);
        return chain;
      };
    },
  });
  return { runner: chain, calls };
}

describe('COMMANDS 完整性', () => {
  it('每条命令的 id 唯一', () => {
    const ids = COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每条命令都有 label、group 和 run', () => {
    for (const command of COMMANDS) {
      expect(command.label.length).toBeGreaterThan(0);
      expect(command.group).toMatch(/^(basic|format|insert|advanced)$/);
      expect(typeof command.run).toBe('function');
    }
  });

  it('斜杠词不重复', () => {
    const slash = COMMANDS.filter((command) => command.slash).map((command) => command.slash!);
    expect(new Set(slash).size).toBe(slash.length);
  });

  it('覆盖手册 04 要求的能力', () => {
    const ids = COMMANDS.map((command) => command.id);
    for (const required of [
      'heading-1',
      'bullet-list',
      'ordered-list',
      'blockquote',
      'code-block',
      'details',
      'math-inline',
      'math-block',
      'mermaid',
      'footnote',
      'table',
      'task-list',
    ]) {
      expect(ids, `缺少命令 ${required}`).toContain(required);
    }
  });
});

describe('filterCommands', () => {
  it('空查询返回全部', () => {
    expect(filterCommands('').length).toBe(COMMANDS.length);
  });

  it('斜杠词精确匹配排最前', () => {
    const result = filterCommands('h1');
    expect(result[0]?.id).toBe('heading-1');
  });

  it('斜杠词前缀匹配', () => {
    const result = filterCommands('head');
    expect(result[0]?.id).toBe('heading-1');
    expect(result.some((command) => command.id === 'heading-2')).toBe(true);
  });

  it('中文标签也能搜到', () => {
    const result = filterCommands('公式');
    expect(result.some((command) => command.id === 'math-inline')).toBe(true);
  });

  it('拼音关键词能搜到', () => {
    const result = filterCommands('gongshi');
    expect(result.some((command) => command.id === 'math-block')).toBe(true);
  });

  it('无匹配返回空数组', () => {
    expect(filterCommands('zzzz')).toEqual([]);
  });

  it('大小写不敏感', () => {
    expect(filterCommands('MERMAID')[0]?.id).toBe('mermaid');
  });

  it('结果按分数降序，不重复', () => {
    const result = filterCommands('math');
    const ids = result.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    // `math` 与 math-inline 的斜杠词精确相等，应排第一；math-block 是前缀匹配排后。
    expect(ids[0]).toBe('math-inline');
    expect(ids).toContain('math-block');
  });
});

describe('groupCommands', () => {
  it('按固定顺序分组，不输出空组', () => {
    const groups = groupCommands(COMMANDS);
    const order = groups.map((entry) => entry.group);
    expect(order).toEqual(['basic', 'format', 'insert']);
    expect(groups.every((entry) => entry.commands.length > 0)).toBe(true);
  });

  it('每组标签都有中文名', () => {
    for (const group of ['basic', 'format', 'insert', 'advanced'] as const) {
      expect(GROUP_LABELS[group].length).toBeGreaterThan(0);
    }
  });
});

describe('命令执行', () => {
  it('toggleBold 走对的链式调用', () => {
    const { runner, calls } = fakeRunner();
    const command = COMMANDS.find((item) => item.id === 'bold') as EditorCommand;
    command.run(runner);
    expect(calls).toEqual(['toggleBold', 'run']);
  });

  it('heading-1 带正确 level', () => {
    const { runner, calls } = fakeRunner();
    const command = COMMANDS.find((item) => item.id === 'heading-1') as EditorCommand;
    command.run(runner);
    expect(calls).toEqual(['toggleHeading({"level":1})', 'run']);
  });

  it('公式块走扩展的 insertBlockMath 而不是 insertContent', () => {
    const { runner, calls } = fakeRunner();
    const command = COMMANDS.find((item) => item.id === 'math-block') as EditorCommand;
    command.run(runner);
    const inserted = calls.find((call) => call.startsWith('insertBlockMath'));
    expect(inserted, '必须用 insertBlockMath，否则只会插入纯文本 $$').toBeDefined();
    expect(inserted).toContain('sum');
  });

  it('行内公式走 insertInlineMath', () => {
    const { runner, calls } = fakeRunner();
    const command = COMMANDS.find((item) => item.id === 'math-inline') as EditorCommand;
    command.run(runner);
    expect(calls.some((call) => call.startsWith('insertInlineMath'))).toBe(true);
  });

  it('mermaid 插入 language=mermaid 的代码块，而不是纯文本围栏', () => {
    const { runner, calls } = fakeRunner();
    const command = COMMANDS.find((item) => item.id === 'mermaid') as EditorCommand;
    command.run(runner);
    const inserted = calls.find((call) => call.startsWith('insertContent'));
    expect(inserted).toContain('"type":"codeBlock"');
    expect(inserted).toContain('"language":"mermaid"');
  });

  it('脚注走扩展命令 insertFootnote，不是 insertContent 文本', () => {
    const { runner, calls } = fakeRunner();
    const command = COMMANDS.find((item) => item.id === 'footnote') as EditorCommand;
    command.run(runner);
    expect(calls).toContain('insertFootnote');
    expect(calls.some((call) => call.startsWith('insertContent'))).toBe(false);
  });

  it('表格带表头行', () => {
    const { runner, calls } = fakeRunner();
    (COMMANDS.find((item) => item.id === 'table') as EditorCommand).run(runner);
    expect(calls).toContain('insertTable({"rows":3,"cols":3,"withHeaderRow":true})');
  });

  it('任务列表走 toggleTaskList', () => {
    const { runner, calls } = fakeRunner();
    (COMMANDS.find((item) => item.id === 'task-list') as EditorCommand).run(runner);
    expect(calls).toContain('toggleTaskList');
  });

  it('每条命令都不会抛异常', () => {
    for (const command of COMMANDS) {
      const { runner } = fakeRunner();
      expect(() => command.run(runner)).not.toThrow();
    }
  });
});

describe('available 过滤', () => {
  it('没有 available 的命令总是可用', () => {
    const result = filterCommands('bold', { isInCodeBlock: true });
    expect(result.length).toBeGreaterThan(0);
  });

  it('自定义 available 生效', () => {
    const always: EditorCommand = {
      id: 'x',
      label: 'x',
      group: 'basic',
      available: (context) => !context.isInCodeBlock,
      run: vi.fn(),
    };
    // 直接验证 available 的语义（COMMANDS 里暂时没有按上下文隐藏的项）。
    expect(always.available?.({ isInCodeBlock: true })).toBe(false);
    expect(always.available?.({})).toBe(true);
  });
});
