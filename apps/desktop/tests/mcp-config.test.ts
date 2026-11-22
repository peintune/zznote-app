/**
 * 外部 AI 配置的生成与解析（MCP-05）。
 *
 * 两头必须对得上：设置页生成的环境变量，MCP 进程的 `scopeFromEnv` 要能读回同样的意思。
 * 这里的「往返」用例就是守这一点：生成 → 解析 → 断言权限，而不是各测各的。
 */

import { describe, expect, it } from 'vitest';

import { scopeFromEnv } from '../src/mcp/main';
import {
  buildConfig,
  buildEnv,
  normalizeFolders,
  packagedScriptPath,
  validateFolders,
  type McpLaunch,
} from '../src/main/mcp-config';

const launch: McpLaunch = {
  command: '/Applications/知周AI笔记.app/Contents/MacOS/知周AI笔记',
  script: '/Applications/知周AI笔记.app/Contents/Resources/mcp/zznote-mcp.cjs',
  vault: '/Users/me/我的笔记库',
};

describe('buildEnv：权限由「勾选 且 Pro」决定', () => {
  it.each([
    [false, false, 'read', '0'],
    [false, true, 'read', '1'],
    [true, false, 'read', '0'],
    [true, true, 'readwrite', '1'],
  ])('allowWrite=%s pro=%s → %s（PRO=%s）', (allowWrite, pro, mode, proFlag) => {
    const env = buildEnv({ allowWrite, exclude: [] }, pro);
    expect(env.ZZNOTE_MCP_MODE).toBe(mode);
    expect(env.ZZNOTE_MCP_PRO).toBe(proFlag);
    expect(env.ELECTRON_RUN_AS_NODE).toBe('1');
  });

  it('没有排除目录时不写 EXCLUDE 变量', () => {
    expect(buildEnv({ allowWrite: false, exclude: [] }, true)).not.toHaveProperty(
      'ZZNOTE_MCP_EXCLUDE',
    );
  });
});

describe('往返：生成的环境变量被 MCP 进程读回同样的意思', () => {
  it('勾选读写 + Pro → 进程可写，授权明确为 Pro', () => {
    const scope = scopeFromEnv(buildEnv({ allowWrite: true, exclude: ['私密'] }, true));
    expect(scope).toMatchObject({ readonly: false, pro: true, exclude: ['私密'] });
  });

  it('勾选读写但不是 Pro → 进程只读，且明确知道不是 Pro', () => {
    const scope = scopeFromEnv(buildEnv({ allowWrite: true, exclude: [] }, false));
    expect(scope.readonly).toBe(true);
    expect(scope.pro).toBe(false);
  });

  it('默认设置 → 只读', () => {
    expect(scopeFromEnv(buildEnv({ allowWrite: false, exclude: [] }, true)).readonly).toBe(true);
  });

  it('多个排除目录原样读回', () => {
    const scope = scopeFromEnv(buildEnv({ allowWrite: false, exclude: ['甲', '乙/丙'] }, false));
    expect(scope.exclude).toEqual(['甲', '乙/丙']);
  });
});

describe('scopeFromEnv：不认识的值一律只读', () => {
  it.each([
    ['没写', {}],
    ['read', { ZZNOTE_MCP_MODE: 'read' }],
    ['拼错', { ZZNOTE_MCP_MODE: 'readwrit' }],
    ['大写', { ZZNOTE_MCP_MODE: 'READWRITE' }],
    ['空串', { ZZNOTE_MCP_MODE: '' }],
    ['true', { ZZNOTE_MCP_MODE: 'true' }],
  ])('%s → 只读', (_name, env) => {
    expect(scopeFromEnv(env).readonly).toBe(true);
  });

  it('只有精确的 readwrite 才开写', () => {
    expect(scopeFromEnv({ ZZNOTE_MCP_MODE: 'readwrite' }).readonly).toBe(false);
  });

  it('PRO 只认 1 / 0；其它值是「未知」而不是 Pro', () => {
    expect(scopeFromEnv({ ZZNOTE_MCP_PRO: '1' }).pro).toBe(true);
    expect(scopeFromEnv({ ZZNOTE_MCP_PRO: '0' }).pro).toBe(false);
    expect(scopeFromEnv({ ZZNOTE_MCP_PRO: 'true' }).pro).toBeUndefined();
    expect(scopeFromEnv({}).pro).toBeUndefined();
  });

  it('没配范围但配了读写：不会被默认只读配置吞掉（此前 main() 里的回退会丢掉它）', () => {
    // 回退逻辑已删除，这里守的是 scopeFromEnv 本身的输出确实带着 readwrite。
    expect(scopeFromEnv({ ZZNOTE_MCP_MODE: 'readwrite' })).toMatchObject({
      include: [],
      exclude: [],
      readonly: false,
    });
  });
});

describe('normalizeFolders / validateFolders', () => {
  it('去空白、首尾斜杠，大小写不敏感去重，保留第一次的写法', () => {
    expect(normalizeFolders(['  私密/ ', '/Private', 'private', '', '私密'])).toEqual([
      '私密',
      'Private',
    ]);
  });

  it('含逗号的目录不放进去（会被 EXCLUDE 变量当成分隔符切成两段）', () => {
    expect(normalizeFolders(['a,b', '正常'])).toEqual(['正常']);
  });

  it('校验：逗号与 .. 都不合规，并返回出问题的那一项', () => {
    expect(validateFolders(['好', 'a,b'])).toBe('a,b');
    expect(validateFolders(['好', '../外面'])).toBe('../外面');
    expect(validateFolders(['好', 'a\\..\\b'])).toBe('a\\..\\b');
    expect(validateFolders(['好', '另一个'])).toBeNull();
  });
});

describe('buildConfig', () => {
  const settings = { allowWrite: true, exclude: ['私密'] };

  it('Claude Code：一条 claude mcp add 命令，环境变量用 -e，命令行放在 -- 之后', () => {
    const built = buildConfig('claude-code', launch, settings, true);
    expect(built.text.startsWith('claude mcp add zznote ')).toBe(true);
    expect(built.text).toContain("-e 'ZZNOTE_MCP_MODE=readwrite'");
    expect(built.text).toContain("-e 'ZZNOTE_MCP_EXCLUDE=私密'");
    expect(built.text).toContain(
      ` -- '${launch.command}' '${launch.script}' '--vault' '${launch.vault}'`,
    );
    expect(built.effective).toBe('readwrite');
  });

  it('路径里有单引号也不会破坏命令（shell 转义）', () => {
    const tricky = { ...launch, vault: "/Users/o'brien/笔记" };
    const built = buildConfig('claude-code', tricky, settings, true);
    expect(built.text).toContain(`'/Users/o'\\''brien/笔记'`);
  });

  it.each(['claude-desktop', 'cursor', 'generic'] as const)(
    '%s：合法 JSON，结构是 mcpServers.zznote',
    (client) => {
      const built = buildConfig(client, launch, settings, true);
      const parsed = JSON.parse(built.text) as {
        mcpServers: { zznote: { command: string; args: string[]; env: Record<string, string> } };
      };
      const entry = parsed.mcpServers.zznote;
      expect(entry.command).toBe(launch.command);
      expect(entry.args).toEqual([launch.script, '--vault', launch.vault]);
      expect(entry.env.ZZNOTE_MCP_MODE).toBe('readwrite');
      expect(entry.env.ELECTRON_RUN_AS_NODE).toBe('1');
    },
  );

  it('勾了读写但不是 Pro：配置是只读，并明说原因', () => {
    const built = buildConfig('claude-desktop', launch, settings, false);
    expect(built.effective).toBe('read');
    expect(JSON.parse(built.text).mcpServers.zznote.env.ZZNOTE_MCP_MODE).toBe('read');
    expect(built.note).toContain('需要 Pro');
  });

  it('只读配置不带「读写」提示', () => {
    const built = buildConfig('generic', launch, { allowWrite: false, exclude: [] }, true);
    expect(built.effective).toBe('read');
    expect(built.note).not.toContain('读写模式');
  });

  it('配置里没有任何密钥字段', () => {
    const text = buildConfig('generic', launch, settings, true).text.toLowerCase();
    for (const word of ['token', 'secret', 'password', 'apikey', 'api_key']) {
      expect(text).not.toContain(word);
    }
  });
});

it('packagedScriptPath：打包后在 resources/mcp 下（asar 之外）', () => {
  expect(packagedScriptPath('/R')).toBe('/R/mcp/zznote-mcp.cjs');
});
