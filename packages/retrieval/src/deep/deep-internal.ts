/**
 * 深度检索的纯判定逻辑（RET-02）。
 *
 * 从 `deep.ts` 抽出来的原因很实际：这些判断「该不该停」「该不该重打分」的规则
 * 是**行为契约**，值得单独测；而它们在 `deep.ts` 里是私有方法，
 * 只能通过「构造成一个恰好触发它的笔记库」来间接验证——那种测试极其脆弱
 * （换分词器、改 chunk 策略都会让它无缘无故红）。
 *
 * 做成纯函数后可以直接断言「同样输入给出什么输出」，这才是它真正的契约。
 */

import type { Evidence, TraceHop } from './types';

/** 停止判定的输入。 */
export interface StopInput {
  /** 判定模型说证据够不够。 */
  sufficient: boolean;
  /** 已选证据。 */
  context: Pick<Evidence, 'role'>[];
  /** 上一跳的轨迹。 */
  lastHop: Pick<TraceHop, 'hop' | 'added' | 'judgeCalls'>;
  /** 判定调用上限。 */
  maxJudge: number;
}

/**
 * 该不该停止扩展。
 *
 * 三条规则，顺序有意义：
 *
 * 1. **非第 0 跳且没有新增** → 停。第 0 跳的 `added === 0` 是「一段都没选中」，
 *    此时 context 为空、没有 seed 可扩展，循环体会自然退出；把它也判成「停」
 *    会让「第 0 跳选到了答案」被误判成需要继续。
 * 2. **有 bridge 就不停**，即便模型说 sufficient。模型说「够了」但有桥接段，
 *    往往意味着它没意识到上下文还能扩展——这是对论文的保守化处理。
 * 3. **预算用尽** → 停。
 */
export function shouldStop(input: StopInput): boolean {
  if (input.lastHop.hop > 0 && input.lastHop.added === 0) return true;
  const hasBridge = input.context.some((item) => item.role === 'bridge');
  if (input.sufficient && !hasBridge) return true;
  return input.maxJudge <= input.lastHop.judgeCalls;
}
