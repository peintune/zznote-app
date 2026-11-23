import { serialize, deserialize } from 'node:v8';
import { MemorySaver } from '@langchain/langgraph-checkpoint';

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
