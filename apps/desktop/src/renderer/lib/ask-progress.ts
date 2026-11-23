/**
 * 问笔记进度事件的归并（AI-11，从 `useAsk` 抽出以便单测）。
 *
 * 事件是主进程推的，到达顺序与时机不受界面控制：用户可能已经点了「停止」再问了
 * 一次，而旧请求的事件还在路上。这里是界面这一层的**唯一**过滤点——
 * 只认当前这一次的 `requestId`，其余一律丢弃。
 *
 * 主进程在取消后也不再推送（`ask-session.ts`），但那是另一道防线：
 * 事件已经在 IPC 管道里的、或者窗口在主进程判断之前就发起了新请求的，
 * 只有这一层能挡住。两道防线各自都要有测试，不能因为有一道就以为另一道可以省。
 */

import type { AiAskEvent } from '@zznote/shared';

export type AskStage = 'retrieve' | 'judge' | 'generate';

/** 界面侧的进度状态。 */
export interface AskProgress {
  /** 当前认的那一次提问；null 表示没有进行中的提问。 */
  current: string | null;
  /** 流式到达的回答（累计全文）。 */
  streamed: string;
  stage: AskStage | null;
  retrieval?: RetrievalProgress;
}

export interface RetrievalProgress {
  candidates: string[];
  selected: string[];
  candidateCount: number;
  selectedCount: number;
  hop: number;
}

export function emptyRetrieval(): RetrievalProgress {
  return { candidates: [], selected: [], candidateCount: 0, selectedCount: 0, hop: 0 };
}

/**
 * 把一个事件并入状态；返回新状态。事件不属于当前提问时原样返回（同一个对象）。
 * 纯函数：不改入参，方便断言。
 */
export function applyAskEvent(state: AskProgress, event: AiAskEvent): AskProgress {
  if (event.requestId !== state.current) return state;
  if (event.type === 'text') return { ...state, streamed: event.text };
  if (event.type === 'retrieval') {
    const previous = state.retrieval ?? emptyRetrieval();
    return {
      ...state,
      retrieval: {
        ...previous,
        hop: event.hop,
        ...(event.phase === 'candidate'
          ? {
              candidates: [...new Set([...event.paths, ...previous.candidates])].slice(0, 32),
              candidateCount: event.total,
            }
          : { selected: [...new Set(event.paths)].slice(0, 32), selectedCount: event.total }),
      },
    };
  }
  return event.type === 'stage' ? { ...state, stage: event.stage } : state;
}
