/**
 * 模板、每日笔记、收集箱、历史版本的服务层（ED-06）。
 *
 * 纯逻辑在 `@zznote/core`（`templates.ts` / `history.ts` / `history-policy.ts`），
 * 这里只负责「跟笔记库打交道」：找模板目录、建每日笔记、往收集箱追加、读写快照。
 *
 * 所有出入路径都过 `resolveInVault`（CORE-01），因此模板目录、收集箱目录
 * 即使被配成 `../` 也写不出去。
 */

import path from 'node:path';

import {
  dailyNotePath,
  hasTemplateVariables,
  inboxPath,
  listSnapshots,
  pruneSnapshots,
  purgeHistory,
  readSnapshot,
  renderTemplate,
  SNAPSHOT_RULES,
  writeSnapshot,
  type Vault,
} from '@zznote/core';
import { ZZ_ERROR_CODES, ZzError, type IpcOutput } from '@zznote/shared';

import { activeVault } from './vault-service';
import { accountService } from './account-state';

function requireHistoryAccount(): void {
  if (!accountService()?.current().signedIn)
    throw new ZzError(ZZ_ERROR_CODES.ZZ_ACCOUNT_SIGNIN_REQUIRED, '恢复历史版本需要先注册或登录。');
}

/** 模板目录（手册 03 的目录约定）。 */
const TEMPLATE_DIR = 'templates';

/** 免费版保留的历史份数（手册 03：Pro 才是 100）。 */
const FREE_KEEP = 3;

function requireVault(vault: Vault | undefined): Vault {
  if (!vault) throw new ZzError(ZZ_ERROR_CODES.ZZ_VAULT_NOT_FOUND, '尚未打开笔记库');
  return vault;
}

/**
 * 列出模板。
 *
 * 只取 `templates/` 下一层的 `.md`（不进子目录）：模板是「平的几个选项」，
 * 允许嵌套会让菜单变复杂，而用户真正需要分类时可以直接在文件名上分组。
 */
export async function listTemplates(vault: Vault | undefined): Promise<IpcOutput<'template.list'>> {
  const active = requireVault(vault);
  const entries = await active.list(TEMPLATE_DIR).catch(() => []);
  const templates = entries
    .filter((entry) => entry.kind === 'file' && /\.(md|markdown)$/i.test(entry.path))
    .map((entry) => ({
      name: (entry.path.split('/').pop() ?? entry.path).replace(/\.(md|markdown)$/i, ''),
      relPath: entry.path,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { templates };
}

/** 渲染一个模板。 */
export async function renderTemplateFile(
  vault: Vault | undefined,
  input: { relPath: string; title: string; date?: string },
): Promise<IpcOutput<'template.render'>> {
  const active = requireVault(vault);
  const result = await active.read(input.relPath);
  const now = input.date ? new Date(input.date) : new Date();
  const rendered = renderTemplate(result.content, {
    now: Number.isNaN(now.getTime()) ? new Date() : now,
    title: input.title,
  });
  return { content: rendered.content, cursor: rendered.cursor };
}

/**
 * 打开今天的每日笔记（不存在就按模板创建）。
 *
 * 「按模板创建」的模板名固定为 `每日笔记`：约定俗成，且避免再引入一个设置项。
 * 找不到该模板就建一篇只有标题的空笔记——**创建动作不能因为缺模板而失败**。
 */
export async function openDailyNote(
  vault: Vault | undefined,
  input: { date?: string },
): Promise<IpcOutput<'daily.open'>> {
  const active = requireVault(vault);
  const now = input.date ? new Date(input.date) : new Date();
  const date = Number.isNaN(now.getTime()) ? new Date() : now;
  const relPath = dailyNotePath(date);

  const existing = await active.resolve(relPath);
  if (existing.exists) return { relPath, created: false };

  let content = `# ${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}\n\n`;
  const templatePath = `${TEMPLATE_DIR}/每日笔记.md`;
  const template = await active.read(templatePath).catch(() => null);
  if (template) {
    content = renderTemplate(template.content, {
      now: date,
      title: relPath.split('/').pop()?.replace(/\.md$/, '') ?? '',
    }).content;
  }

  await active.write(relPath, content, { expected: null });
  return { relPath, created: true };
}

/**
 * 往收集箱追加一条（快速记录）。
 *
 * 追加而不是覆盖：快速记录的语义是「先扔进去」，多次记录必须都能留下。
 * 用 `\n- ` 前缀把每次输入变成列表项——比逐行纯文本更容易事后整理。
 */
export async function appendCapture(
  vault: Vault | undefined,
  input: { text: string },
): Promise<IpcOutput<'capture.append'>> {
  const active = requireVault(vault);
  const relPath = inboxPath(new Date());

  const existing = await active.read(relPath).catch(() => null);
  const line = `- ${input.text.trim().replace(/\r?\n/g, ' ')}`;
  const content = existing ? `${existing.content.replace(/\n?$/, '\n')}${line}\n` : `${line}\n`;

  // 有旧内容时带 `expected` 做冲突检测；新建时 `expected: null`。
  await active.write(relPath, content, {
    expected: existing ? existing.version : null,
  });

  return { relPath, appended: true };
}

/** 列出某篇笔记的历史快照（免费版只给最近 3 份）。 */
export async function listHistory(
  vault: Vault | undefined,
  input: { relPath: string },
): Promise<IpcOutput<'history.list'>> {
  const active = requireVault(vault);
  const snapshots = await listSnapshots(active.root, input.relPath);
  return {
    snapshots: snapshots
      .slice(-FREE_KEEP)
      .reverse()
      .map((entry) => ({ at: entry.at, size: entry.size })),
  };
}

/** 读一份快照的内容（用于预览与 diff）。 */
export async function readHistory(
  vault: Vault | undefined,
  input: { relPath: string; at: number },
): Promise<IpcOutput<'history.read'>> {
  const active = requireVault(vault);
  const snapshots = await listSnapshots(active.root, input.relPath);
  const target = snapshots.find((entry) => entry.at === input.at);
  if (!target) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '找不到这个历史版本');
  }
  return { content: await readSnapshot(active.root, target.relPath) };
}

/**
 * 恢复一份快照。
 *
 * 恢复前先**把当前内容存成一份快照**——否则「恢复错了」就再也回不去，
 * 这是所有「恢复」类操作都应该有的兜底。
 */
export async function restoreHistory(
  vault: Vault | undefined,
  input: { relPath: string; at: number },
): Promise<IpcOutput<'history.restore'>> {
  requireHistoryAccount();
  const active = requireVault(vault);
  const snapshots = await listSnapshots(active.root, input.relPath);
  const target = snapshots.find((entry) => entry.at === input.at);
  if (!target) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '找不到这个历史版本');
  }

  const content = await readSnapshot(active.root, target.relPath);

  const current = await active.read(input.relPath).catch(() => null);
  if (current) {
    // 恢复前的现场，先存下来。
    await writeSnapshot(active.root, input.relPath, current.content);
  }

  requireHistoryAccount();
  await active.write(input.relPath, content, {
    expected: current ? current.version : null,
    force: false,
  });

  return { restored: true, content };
}

/**
 * 每篇笔记的保存状态（进程内，不写进笔记库）。
 *
 * `snapshotAt` 是上次真正存快照的时间，`savedAt` / `savedLength` 是上次保存的时间与长度。
 * 三者缺一：只用 `snapshotAt` 会让「首次保存只记基准」之后永远等不到 10 分钟，
 * 于是「改了 30% 也不存」——这正是 E2E 抓到的行为。
 */
interface SaveState {
  snapshotAt: number | null;
  savedAt: number;
  savedLength: number;
}

const saveStates = new Map<string, SaveState>();

/**
 * 保存前按策略存一份快照（ED-06）。
 *
 * 两个参数必须分开，这是本函数唯一容易做错的地方：
 * - `previous`：**要存进快照的旧内容**（磁盘上现在的文本）；
 * - `next`：**即将写入的新内容**，只用来算「变化了多少」。
 *
 * 合成一个参数是错的：传 `previous` 会让「改了 30%」永远看不出来
 * （旧内容与上次保存的旧内容必然一样大），传 `next` 则会把新内容存成
 * 「历史版本」——用户点开发现和当前一模一样，而真正想找回的旧版不在里面。
 * 两种错法 E2E 都实际出现过。
 *
 * **失败绝不外抛**：历史版本是附加价值，快照写不进去不该让保存失败。
 */
export async function maybeSnapshot(
  relPath: string,
  previous: { content: string },
  next: { content: string },
  options: { now?: number; keep?: number } = {},
): Promise<{ snapshotAt: number | null }> {
  const vault = activeVault();
  if (!vault) return { snapshotAt: null };

  const now = options.now ?? Date.now();
  const nextLength = Array.from(next.content).length;
  const state = saveStates.get(relPath);

  // 先落状态：即便这次不存快照，「上次保存」也要更新。
  saveStates.set(relPath, {
    snapshotAt: state?.snapshotAt ?? null,
    savedAt: now,
    savedLength: nextLength,
  });

  // 首次保存只记基准：用户此刻没有可回退的内容。
  if (!state) return { snapshotAt: null };

  const elapsed = now - (state.snapshotAt ?? state.savedAt);
  const ratio =
    state.savedLength === 0
      ? nextLength > 0
        ? 1
        : 0
      : Math.abs(nextLength - state.savedLength) / state.savedLength;

  const due = elapsed >= SNAPSHOT_RULES.minIntervalMs || ratio >= SNAPSHOT_RULES.changeRatio;
  if (!due) return { snapshotAt: null };

  try {
    const written = await writeSnapshot(vault.root, relPath, previous.content, now);
    saveStates.set(relPath, { snapshotAt: now, savedAt: now, savedLength: nextLength });
    await pruneSnapshots(vault.root, relPath, { keep: options.keep ?? FREE_KEEP, now });
    return { snapshotAt: written.at };
  } catch {
    return { snapshotAt: null };
  }
}

/** 笔记被删除时清掉它的历史（避免孤儿快照越积越多）。 */
export async function dropHistory(vault: Vault, relPath: string): Promise<void> {
  await purgeHistory(vault.root, relPath);
}

/** 判断模板内容是否含变量（界面据此提示）。 */
export function templateHasVariables(content: string): boolean {
  return hasTemplateVariables(content);
}

/** 模板目录的绝对路径（界面「打开模板目录」用）。 */
export function templateDir(vault: Vault): string {
  return path.join(vault.root, TEMPLATE_DIR);
}
