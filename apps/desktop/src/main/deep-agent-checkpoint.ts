import { serialize, deserialize } from 'node:v8';
import { ERROR, MemorySaver } from '@langchain/langgraph-checkpoint';
import { HOSTED_INTERRUPTED_MESSAGE, HOSTED_UNAVAILABLE_MESSAGE } from '@zznote/ai';
import type { PendingAgentRun } from '@zznote/shared';
import { AGENT_CALL_LIMIT_MESSAGE } from './agent-budget';

export interface AgentCheckpoint {
  id: string;
  data: Uint8Array | null;
  save: (data: Uint8Array) => void;
}

type Snapshot = Pick<MemorySaver, 'storage' | 'writes'> & { version: 1 };

/** One bounded graph snapshot per unfinished run, saved atomically by the conversation database. */
export class AgentCheckpointSaver extends MemorySaver {
  constructor(private readonly checkpoint: AgentCheckpoint) {
    super();
    if (checkpoint.data) {
      const saved = deserialize(checkpoint.data) as Snapshot;
      if (saved.version !== 1 || !saved.storage || !saved.writes) {
        throw new Error('任务检查点不兼容，请在新的会话中开始任务。');
      }
      this.storage = saved.storage;
      this.writes = saved.writes;
    }
  }

  private persist(): void {
    const data = serialize({
      version: 1,
      storage: this.storage,
      writes: this.writes,
    } satisfies Snapshot);
    if (data.length > 8 * 1024 * 1024) throw new Error('任务状态已达到本地存储上限。');
    this.checkpoint.save(data);
  }

  override async put(...args: Parameters<MemorySaver['put']>) {
    const config = await super.put(...args);
    this.persist();
    return config;
  }

  override async putWrites(...args: Parameters<MemorySaver['putWrites']>): Promise<void> {
    await super.putWrites(...args);
    this.persist();
  }
}

export async function checkpointPauseReason(
  id: string,
  data: Uint8Array,
): Promise<PendingAgentRun['pauseReason']> {
  try {
    const saver = new AgentCheckpointSaver({ id, data, save: () => undefined });
    const checkpoint = await saver.getTuple({ configurable: { thread_id: id } });
    for (const [, channel, error] of checkpoint?.pendingWrites ?? []) {
      if (channel !== ERROR || typeof error !== 'object' || !error || !('message' in error))
        continue;
      if (error.message === AGENT_CALL_LIMIT_MESSAGE) return 'callLimit';
      if (error.message === HOSTED_INTERRUPTED_MESSAGE) return 'hostedInterrupted';
      if (error.message === HOSTED_UNAVAILABLE_MESSAGE) return 'hostedUnavailable';
    }
  } catch {
    return undefined;
  }
}
