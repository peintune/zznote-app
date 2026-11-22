/**
 * 遥测开关的偏好文件（PLT-05 起，UI-10 抽出）。
 *
 * 之前这几行写在 Electron 入口 `index.ts` 里，没法单测。抽出来是因为首次启动要靠它回答
 * 一个新问题：**用户有没有做过选择**。
 *
 * ## 三种状态，不是两种
 *
 * | 文件 | 含义 | 是否要问用户 |
 * |---|---|---|
 * | 不存在 / 读不了 / 内容不是 `{ enabled: boolean }` | 没选过 | 要 |
 * | `{"enabled":false}` | 用户选了「不发送」 | 不要 |
 * | `{"enabled":true}` | 用户选了「发送」 | 不要 |
 *
 * 「关闭时写 `false` 而不是删文件」这条约定在 PLT-05 就有，正是为这一刻：文件存在，才能区分
 * 「选了不发」和「还没选」。把它们混成一种，要么每次启动都再问一遍，要么永远不问。
 *
 * 文件坏了按「没选过」处理而不是「选了不发」：坏文件不是用户的意思，重新问一次比替他决定好。
 * 但**在用户回答之前，遥测一直是关闭的**（见 `readTelemetryEnabled`）。
 */

import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export interface TelemetryChoice {
  /** 用户是否做过选择。 */
  decided: boolean;
  /** 当前是否开启；没选过时恒为 false。 */
  enabled: boolean;
}

/** 读偏好。任何读不出来的情况都是「没选过」，且不开启。 */
export function readTelemetryChoice(file: string): TelemetryChoice {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { enabled?: unknown };
    if (typeof raw.enabled === 'boolean') return { decided: true, enabled: raw.enabled };
  } catch {
    // 文件不存在、读不了、不是 JSON：都当作没选过。
  }
  return { decided: false, enabled: false };
}

/** 开关当前值。没选过时是 false：手册要求默认关闭，同意必须由用户明确做出。 */
export function readTelemetryEnabled(file: string): boolean {
  return readTelemetryChoice(file).enabled;
}

/**
 * 记下用户的选择。关闭时也写 `false`，见文件头。
 *
 * 先写临时文件再改名：写到一半被杀不会留下半截 JSON（半截 JSON 会被当成「没选过」，
 * 用户下次启动又被问一次）。写失败返回 `false`，由调用方决定怎么办。
 */
export function writeTelemetryChoice(file: string, enabled: boolean): boolean {
  const tmp = `${file}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify({ enabled }), { mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/**
 * 首次启动说明要不要问。
 *
 * 端到端测试每次都用全新的用户目录，所以每个测试一启动都「没选过」，首次启动的对话框会挡住
 * 其余几十个测试要点的界面。因此测试环境（`ZZNOTE_E2E=1`）默认当作「选过了」，
 * 只有专门测这个对话框的用例设 `ZZNOTE_E2E_FIRST_RUN=1` 才会真的问。
 * 生产环境不受这两个变量影响。
 */
export function isTelemetryDecided(file: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ZZNOTE_E2E === '1' && env.ZZNOTE_E2E_FIRST_RUN !== '1') return true;
  return readTelemetryChoice(file).decided;
}
