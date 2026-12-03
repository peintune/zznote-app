import { ZzError } from '@zznote/shared';

export const MAX_AGENT_CALLS = 20;
const MAX_HOSTED_RETRIES = 3;
const MAX_JUDGE_CALLS = 4;
export const AGENT_CALL_LIMIT_MESSAGE = '本次运行已达到模型调用上限，可以继续任务。';

export function createAgentBudget(signal: AbortSignal) {
  let agentCalls = 0;
  let hostedRetries = 0;
  let judgeCalls = 0;
  return {
    shouldFinalize: () => agentCalls >= MAX_AGENT_CALLS - 1,
    reserveCall() {
      signal.throwIfAborted();
      if (agentCalls >= MAX_AGENT_CALLS) {
        throw new ZzError('ZZ_AI_TASK_LIMIT', AGENT_CALL_LIMIT_MESSAGE);
      }
      agentCalls += 1;
    },
    reserveHostedRetry() {
      signal.throwIfAborted();
      if (hostedRetries >= MAX_HOSTED_RETRIES) return false;
      hostedRetries += 1;
      return true;
    },
    reserveJudgeCall() {
      signal.throwIfAborted();
      if (judgeCalls >= MAX_JUDGE_CALLS) throw new Error('本轮证据判定额度已用完。');
      judgeCalls += 1;
    },
  };
}
