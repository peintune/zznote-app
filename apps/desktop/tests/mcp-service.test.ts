/**
 * 外部 AI 设置的主进程服务（MCP-05）：落盘、校验、按授权生成配置。
 *
 * Pro 状态在真实应用里只能靠签名授权得到，E2E 里没法凭空造出来，
 * 所以这里把 `currentTier` 打桩，直接驱动 `mcp-service` 的真实代码路径。
 * 「生成的配置交给真实打包进程后是否生效」在 `tests/mcp-config-bundle.test.mjs`。
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  tier: 'free' as 'free' | 'pro',
  userData: '',
  resources: '',
  vault: undefined as string | undefined,
  packaged: true,
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => state.userData,
    get isPackaged() {
      return state.packaged;
    },
  },
}));
vi.mock('../src/main/account-state', () => ({ currentTier: () => state.tier }));
vi.mock('../src/main/vault-service', () => ({ activeVaultRoot: () => state.vault }));

import {
  buildMcpConfig,
  mcpState,
  readMcpSettings,
  saveMcpSettings,
  writeMcpSettings,
} from '../src/main/mcp-service';

const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-mcp-svc-'));
  dirs.push(dir);
  return dir;
};

beforeEach(() => {
  state.tier = 'free';
  state.userData = tmp();
  state.resources = tmp();
  state.vault = tmp();
  state.packaged = true;
  Object.defineProperty(process, 'resourcesPath', { value: state.resources, configurable: true });
  mkdirSync(path.join(state.resources, 'mcp'), { recursive: true });
  writeFileSync(path.join(state.resources, 'mcp', 'zznote-mcp.cjs'), '// stub');
});

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * 一句话里的环境变量：`KEY=VALUE`，多个之间用中文逗号分隔（见 buildConfig）。
 * 值含空格、逗号、引号时是双引号包着的（见 quoteIfNeeded），这里还原成原值。
 * 不认引号的旧解析器会把 `a b` 截成 `a`：这正是下面隐私回归测试要抓的。
 */
const env = (text: string): Record<string, string> =>
  Object.fromEntries(
    [...text.matchAll(/([A-Z_]+)=("(?:[^"\\]|\\.)*"|[^，。\s]*)/g)].map((match) => {
      const raw = match[2]!;
      return [match[1]!, raw.startsWith('"') ? raw.slice(1, -1).replace(/\\"/g, '"') : raw];
    }),
  );

describe('设置的读写', () => {
  it('没有文件时是默认值：只读、不排除任何目录', () => {
    expect(readMcpSettings()).toEqual({ allowWrite: false, exclude: [] });
  });

  it('保存后读回；保存时目录被规范化并去重', () => {
    const saved = saveMcpSettings({ allowWrite: true, exclude: [' 私密/ ', '私密', '/Private'] });
    expect(saved).toEqual({ allowWrite: true, exclude: ['私密', 'Private'] });
    expect(readMcpSettings()).toEqual(saved);
  });

  it.each([
    ['坏 JSON', '{nope'],
    ['字段多余', '{"allowWrite":true,"exclude":[],"x":1}'],
    ['类型不对', '{"allowWrite":"yes","exclude":[]}'],
    ['目录含 ..', '{"allowWrite":true,"exclude":["../x"]}'],
  ])('磁盘上的文件不可信：%s → 回到默认（不会因为坏文件而开启写入）', (_name, content) => {
    writeFileSync(path.join(state.userData, 'mcp-settings.json'), content);
    expect(readMcpSettings()).toEqual({ allowWrite: false, exclude: [] });
  });

  it('含逗号或 .. 的目录被拒绝，且不落盘', () => {
    expect(() => saveMcpSettings({ allowWrite: true, exclude: ['a,b'] })).toThrow('目录不合法');
    expect(() => saveMcpSettings({ allowWrite: true, exclude: ['x/../y'] })).toThrow('目录不合法');
    expect(readMcpSettings()).toEqual({ allowWrite: false, exclude: [] });
  });

  it('写入是原子的：不留下 .tmp 文件', () => {
    writeMcpSettings({ allowWrite: true, exclude: [] }, path.join(state.userData, 'x.json'));
    expect(() => readFileSync(path.join(state.userData, 'x.json.tmp'))).toThrow();
  });
});

describe('mcpState', () => {
  it('反映授权、脚本是否存在、有没有笔记库', () => {
    expect(mcpState()).toMatchObject({ pro: false, scriptAvailable: true, hasVault: true });
    state.tier = 'pro';
    state.vault = undefined;
    expect(mcpState()).toMatchObject({ pro: true, hasVault: false });
  });

  it('打包后找不到脚本时如实告知', () => {
    rmSync(path.join(state.resources, 'mcp'), { recursive: true });
    expect(mcpState().scriptAvailable).toBe(false);
  });
});

describe('buildMcpConfig：权限随授权变化', () => {
  it('Pro + 勾选读写 → 读写', () => {
    state.tier = 'pro';
    saveMcpSettings({ allowWrite: true, exclude: ['私密'] });
    const built = buildMcpConfig();
    expect(built.effective).toBe('readwrite');
    expect(env(built.text)).toMatchObject({
      ZZNOTE_MCP_MODE: 'readwrite',
      ZZNOTE_MCP_PRO: '1',
      ZZNOTE_MCP_EXCLUDE: '私密',
    });
  });

  it('免费版 + 勾选读写 → 只读，并说明原因', () => {
    saveMcpSettings({ allowWrite: true, exclude: [] });
    const built = buildMcpConfig();
    expect(built.effective).toBe('read');
    expect(env(built.text)).toMatchObject({ ZZNOTE_MCP_MODE: 'read', ZZNOTE_MCP_PRO: '0' });
    expect(built.note).toContain('需要 Pro');
  });

  it('授权失效后重新生成：同样的设置不再给读写（旧配置不会自己更新，见 ADR 0098）', () => {
    state.tier = 'pro';
    saveMcpSettings({ allowWrite: true, exclude: [] });
    expect(buildMcpConfig().effective).toBe('readwrite');
    state.tier = 'free';
    expect(buildMcpConfig().effective).toBe('read');
  });

  it('带空格的排除目录完整交给 Agent（隐私：不能被截断后漏排除）', () => {
    saveMcpSettings({ allowWrite: false, exclude: ['my private', '私密'] });
    const built = buildMcpConfig();
    expect(env(built.text).ZZNOTE_MCP_EXCLUDE).toBe('my private,私密');
  });

  it('脚本路径与笔记库路径是真实的', () => {
    const built = buildMcpConfig();
    expect(built.text).toContain(path.join(state.resources, 'mcp', 'zznote-mcp.cjs'));
    expect(built.text).toContain(`--vault ${state.vault}`);
  });

  it('没有笔记库：报错而不是生成指向空路径的配置', () => {
    state.vault = undefined;
    expect(() => buildMcpConfig()).toThrow('笔记库');
  });

  it('找不到脚本：报错而不是生成一个跑不起来的配置', () => {
    rmSync(path.join(state.resources, 'mcp'), { recursive: true });
    expect(() => buildMcpConfig()).toThrow('启动脚本');
  });
});
