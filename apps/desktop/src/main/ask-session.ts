/**
 * 一次提问的运行时：编号、取消、进度推送、阶段计时（AI-11）。
 *
 * 从 `ask-service.ts` 拆出来：那边负责「检索 → 判定 → 生成」的编排，
 * 这里负责「这次提问是谁、能不能取消、进度怎么推给界面、各阶段花了多久」。
 * 两件事互不依赖，拆开后各自都能单独测。
 *
 * ## 为什么要有 requestId
 *
 * 界面可能在上一次提问还没结束时又发起一次（连点、改了问题再回车）。
 * 没有编号的话，旧请求晚到的文字增量会写进新请求的回答里——
 * 用户看到的是两次回答的碎片拼在一起，而且不会有任何报错。
 *
 * ## 推送载荷收到最小
 *
 * 事件带 requestId、回答文字/阶段及 UI-08 有上限的库内文件名，不带证据正文。
 * 规则 13：日志与错误上报里不能出现笔记内容；载荷越小，意外被带出去的东西越少。
 */

import { ZZ_ERROR_CODES, ZzError, type AgentPlan, type AiAskEvent } from '@zznote/shared';

/** 推送函数：生产环境是 `webContents.send`，测试里是数组 push。 */
export type AskEmit = (event: AiAskEvent) => void;

/** 各阶段耗时（与 `ai.ask` 出参的 `timings` 同形）。 */
export interface AskTimings {
  totalMs: number;
  /** 本地检索耗时，已扣除等判定模型的时间。 */
  retrieveMs: number;
  judgeCalls: number;
  judgeMs: number;
  generateMs: number | null;
  firstTokenMs: number | null;
}

/** 正在进行的提问，按 requestId 登记，供取消查找。 */
const running = new Map<string, AbortController>();

/**
 * 取消一次提问。找不到（已结束或编号不对）返回 false，不抛错：
 * 用户点「取消」的瞬间回答恰好完成，是正常的竞态，不是错误。
 */
export function cancelAsk(requestId: string): boolean {
  const controller = running.get(requestId);
  if (!controller) return false;
  controller.abort(new Error('已取消。'));
  return true;
}

/** 一次提问的会话对象。 */
export interface AskSession {
  /** 贯穿检索与生成的取消信号。 */
  readonly signal: AbortSignal;
  /** 标记进入某个阶段（推送给界面，并为耗时计时）。 */
  stage(name: 'retrieve' | 'judge' | 'generate'): void;
  plan(plan: AgentPlan): void;
  /**
   * 包住一次判定调用：计次、计时，并推送 `judge` 阶段。
   * 判定耗时单独记，不算进本地检索——否则「检索慢」会被误解成 BM25 慢。
   */
  trackJudge<T>(run: () => Promise<T>): Promise<T>;
  /** 改写是模型等待，不能算进本地检索耗时。 */
  trackRewrite<T>(run: () => Promise<T>): Promise<T>;
  /** 回答文字的累计全文；同时记录首字时间。 */
  text(full: string): void;
  retrieval(event: { phase: 'candidate' | 'selected'; hop: number; paths: string[] }): void;
  /** 结束并取出耗时。必须调用，否则取消登记会泄漏。 */
  finish(): AskTimings;
}

/**
 * 开始一次提问。
 *
 * `requestId` 缺省（旧调用方或测试）时不登记、不推送，只计时——
 * 保持 `ai.ask` 在没有界面订阅时仍然是一次普通的请求-响应。
 */
export function beginAsk(requestId: string | undefined, emit: AskEmit): AskSession {
  if (requestId && running.has(requestId)) {
    throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '提问编号正在使用。');
  }
  const controller = new AbortController();
  if (requestId) running.set(requestId, controller);

  const startedAt = Date.now();
  let generateStartedAt: number | null = null;
  let firstTokenAt: number | null = null;
  let judgeCalls = 0;
  let judgeMs = 0;
  let rewriteMs = 0;
  let finished = false;
  const candidates = new Set<string>();

  const push = (event: AiAskEvent): void => {
    if (!requestId) return;
    // 取消之后不再推：界面已经放弃了这次提问，晚到的增量只会造成闪烁。
    if (controller.signal.aborted) return;
    emit(event);
  };

  return {
    signal: controller.signal,

    plan(plan) {
      if (requestId) push({ type: 'plan', requestId, plan });
    },

    stage(name) {
      if (name === 'generate') generateStartedAt = Date.now();
      if (requestId) push({ type: 'stage', requestId, stage: name });
    },

    async trackJudge(run) {
      judgeCalls += 1;
      if (requestId) push({ type: 'stage', requestId, stage: 'judge' });
      const began = Date.now();
      try {
        return await run();
      } finally {
        judgeMs += Date.now() - began;
        // 判定回来了，接下来是本地的扩展词与下一跳检索，直到下一次判定或生成。
        if (requestId) push({ type: 'stage', requestId, stage: 'retrieve' });
      }
    },

    async trackRewrite(run) {
      const began = Date.now();
      try {
        return await run();
      } finally {
        rewriteMs += Date.now() - began;
      }
    },

    text(full) {
      if (full === '') return;
      firstTokenAt ??= Date.now();
      if (requestId) push({ type: 'text', requestId, text: full });
    },

    retrieval(event) {
      if (!requestId || controller.signal.aborted) return;
      const unique = new Set(event.paths);
      if (event.phase === 'candidate') for (const path of unique) candidates.add(path);
      const paths = [...unique].slice(-32);
      push({
        type: 'retrieval',
        requestId,
        phase: event.phase,
        hop: event.hop,
        paths,
        total: event.phase === 'candidate' ? candidates.size : unique.size,
      });
    },

    finish() {
      if (!finished) {
        finished = true;
        if (requestId && running.get(requestId) === controller) running.delete(requestId);
      }
      const now = Date.now();
      // 检索阶段 = 开始到进入生成（没进入过生成就算到现在），再扣掉等模型的时间。
      const retrievePhase = (generateStartedAt ?? now) - startedAt;
      return {
        totalMs: now - startedAt,
        retrieveMs: Math.max(0, retrievePhase - judgeMs - rewriteMs),
        judgeCalls,
        judgeMs,
        generateMs: generateStartedAt === null ? null : now - generateStartedAt,
        firstTokenMs: firstTokenAt === null ? null : firstTokenAt - startedAt,
      };
    },
  };
}
