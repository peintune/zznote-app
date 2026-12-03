import { randomUUID } from 'node:crypto';
import { AIMessage, HumanMessage, isAIMessage, type BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { isCommand, type StateSnapshot } from '@langchain/langgraph';
import { type ChatMessage } from '@zznote/ai';
import { AgentPlanSchema, type AgentPlan } from '@zznote/shared';
import { createDeepAgent, registerHarnessProfile, StateBackend } from 'deepagents';
import { createMiddleware, todoListMiddleware } from 'langchain';

import { AGENT_CALL_LIMIT_MESSAGE, MAX_AGENT_CALLS } from './agent-budget';
import { AgentCheckpointSaver, type AgentCheckpoint } from './deep-agent-checkpoint';
import {
  DesktopAgentModel,
  isToolResponseError,
  type AgentGenerate,
  type ClosingDocument,
} from './deep-agent-model';

function errorMessage(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'message' in error ? error.message : error;
}

export async function invokeDeepAgent(input: {
  system: string;
  messages: ChatMessage[];
  tools: StructuredToolInterface[];
  dispatch: AgentGenerate;
  reserveCall: () => void;
  reserveHostedRetry?: () => boolean;
  shouldFinalize?: () => boolean;
  closingDocument?: () => ClosingDocument | undefined;
  onCallLimit?: () => string | undefined;
  signal: AbortSignal;
  onPlan?: ((plan: AgentPlan) => void) | undefined;
  onRestore?: ((messages: BaseMessage[]) => void) | undefined;
  checkpoint?: AgentCheckpoint | undefined;
}): Promise<{ answer: string; messages: BaseMessage[] }> {
  // Inherited development flags must never turn a user's runs into external traces.
  delete process.env.LANGCHAIN_TRACING;
  process.env.LANGCHAIN_TRACING_V2 = 'false';
  process.env.LANGSMITH_TRACING = 'false';
  registerHarnessProfile('zznote:agent', {
    generalPurposeSubagent: { enabled: false },
    excludedTools: [
      'ls',
      'read_file',
      'write_file',
      'edit_file',
      'delete',
      'glob',
      'grep',
      'execute',
    ],
  });
  let lastPlan = '';
  function publishPlan(state: unknown): void {
    if (
      !input.onPlan ||
      !state ||
      typeof state !== 'object' ||
      !('todos' in state) ||
      !Array.isArray(state.todos)
    )
      return;
    const parsed = AgentPlanSchema.safeParse(
      state.todos.slice(0, 8).map((task: unknown) => {
        if (
          !task ||
          typeof task !== 'object' ||
          !('content' in task) ||
          !('status' in task) ||
          typeof task.content !== 'string'
        )
          return null;
        return { content: task.content.trim().slice(0, 180), status: task.status };
      }),
    );
    if (!parsed.success) return;
    const next = JSON.stringify(parsed.data);
    if (next === lastPlan) return;
    lastPlan = next;
    input.onPlan(parsed.data);
  }
  const allowed = new Set(['write_todos', ...input.tools.map((tool) => tool.name)]);
  let scheduled = Promise.resolve();
  const model = new DesktopAgentModel(
    input.dispatch,
    allowed,
    () => {
      try {
        input.reserveCall();
      } catch (error) {
        if (errorMessage(error) === AGENT_CALL_LIMIT_MESSAGE) {
          const delivered = input.onCallLimit?.();
          if (delivered) return delivered;
        }
        throw error;
      }
    },
    () => input.shouldFinalize?.() === true,
    input.reserveHostedRetry,
    input.closingDocument,
  );
  const agent = createDeepAgent({
    name: 'zznote-agent',
    model,
    tools: input.tools,
    middleware: [
      todoListMiddleware(),
      // Some providers return more than one call despite parallel_tool_calls=false.
      // Serialize local tools so evidence gets stable citation ordinals within a turn.
      createMiddleware({
        name: 'ZznoteToolOrder',
        wrapToolCall(request, handler) {
          const pending = scheduled.then(async () => {
            input.signal.throwIfAborted();
            const result = await handler(request);
            if (request.toolCall.name === 'write_todos' && isCommand(result)) {
              publishPlan(result.update);
            }
            return result;
          });
          scheduled = pending.then(
            () => undefined,
            () => undefined,
          );
          return pending;
        },
      }),
    ],
    backend: new StateBackend(),
    systemPrompt: input.system,
    ...(input.checkpoint ? { checkpointer: new AgentCheckpointSaver(input.checkpoint) } : {}),
  });
  const config = {
    configurable: { thread_id: input.checkpoint?.id ?? randomUUID() },
    signal: input.signal,
    recursionLimit: MAX_AGENT_CALLS * 3 + 12,
  };
  const previous = input.checkpoint?.data
    ? ((await agent.getState(config)) as StateSnapshot)
    : null;
  publishPlan(previous?.values);
  const past = (previous?.values as { messages?: BaseMessage[] } | undefined)?.messages;
  const pausedAtCallLimit = previous?.tasks.some(
    (task) => errorMessage(task.error) === AGENT_CALL_LIMIT_MESSAGE,
  );
  if (previous?.tasks.some((task) => isToolResponseError(task.error))) model.retryToolProtocol();
  if (past?.length) input.onRestore?.(past);
  if (pausedAtCallLimit) {
    input.signal.throwIfAborted();
    const delivered = input.onCallLimit?.();
    if (delivered) return { answer: delivered, messages: past ?? [] };
  }
  const finished = previous?.next.length === 0 && isFinished(past);
  const pending = input.closingDocument?.();
  const completed = finished && !pending;
  const initial =
    finished && pending
      ? {
          messages: [
            new HumanMessage(`请继续当前任务，完成所需的 ${pending.formats.join('、')} 文件。`),
          ],
        }
      : past?.length
        ? null
        : {
            messages: input.messages.map((message) =>
              message.role === 'user'
                ? new HumanMessage(message.content)
                : new AIMessage(message.content),
            ),
          };
  const messages = completed && past ? past : (await agent.invoke(initial, config)).messages;
  input.signal.throwIfAborted();
  const answer = messages.at(-1);
  if (input.closingDocument?.()) {
    throw new Error('本次任务的成品还未全部生成，可以继续任务。');
  }
  if (!answer || !isAIMessage(answer) || !answer.text.trim() || answer.tool_calls?.length) {
    throw new Error('助手还没有生成完整回答，可以继续任务。');
  }
  return { answer: answer.text, messages };
}

function isFinished(messages: BaseMessage[] | undefined): boolean {
  const message = messages?.at(-1);
  return Boolean(
    message && isAIMessage(message) && message.text.trim() && !message.tool_calls?.length,
  );
}
