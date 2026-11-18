import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue, StatementResultingChanges } from 'node:sqlite';

import { ASK_HISTORY_MAX_TURNS, MAX_OUTPUT } from '@zznote/ai';
import {
  ConversationDetailSchema,
  ConversationMessageSchema,
  ConversationSummarySchema,
  ConversationTitleSchema,
  ZZ_ERROR_CODES,
  ZzError,
  type ConversationDetail,
  type ConversationMessage,
  type ConversationSummary,
} from '@zznote/shared';

import { openConversationDatabase, transaction } from './database';

export interface ConversationTurn extends Pick<
  ConversationMessage,
  'status' | 'scope' | 'sources' | 'meta'
> {
  question: string;
  answer: string;
}

export interface ConversationStore {
  readonly recovered: boolean;
  close(): void;
  create(vaultId: string): string;
  list(vaultId: string): ConversationSummary[];
  get(vaultId: string, id: string): ConversationDetail;
  assertExists(vaultId: string, id: string): void;
  rename(vaultId: string, id: string, title: string): void;
  delete(vaultId: string, id: string): void;
  clear(vaultId: string): number;
  history(vaultId: string, id: string): { question: string; answer: string }[];
  appendTurn(vaultId: string, id: string, turn: ConversationTurn): number;
}

function missingConversation(): ZzError {
  return new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '找不到问答会话');
}

function requireChange(result: StatementResultingChanges): void {
  if (Number(result.changes) === 0) throw missingConversation();
}

function parseJson(value: SQLOutputValue | undefined): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function decodeMessage(row: Record<string, SQLOutputValue>): Record<string, unknown> {
  return {
    id: row.id,
    role: row.role,
    status: row.status,
    content: row.content,
    scope: parseJson(row.scope_json),
    sources: parseJson(row.sources_json),
    meta: parseJson(row.meta_json),
    createdAt: row.created_at,
  };
}

const turnDetailsSchema = ConversationMessageSchema.pick({
  scope: true,
  sources: true,
  meta: true,
});

class SqliteConversationStore implements ConversationStore {
  constructor(
    private readonly db: DatabaseSync,
    readonly recovered: boolean,
  ) {}

  close(): void {
    this.db.close();
  }

  create(vaultId: string): string {
    const id = randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        "INSERT INTO conversations (id, vault_id, title, created_at, updated_at) VALUES (?, ?, '', ?, ?)",
      )
      .run(id, vaultId, now, now);
    return id;
  }

  list(vaultId: string): ConversationSummary[] {
    return this.db
      .prepare(
        `
        SELECT c.id, c.title, c.updated_at AS updatedAt,
               (SELECT COUNT(*) FROM messages WHERE conversation_id = c.id) AS messageCount
        FROM conversations AS c
        WHERE c.vault_id = ?
        ORDER BY c.updated_at DESC, c.rowid DESC
      `,
      )
      .all(vaultId)
      .map((row) => ConversationSummarySchema.parse(row));
  }

  private find(vaultId: string, id: string): Record<string, SQLOutputValue> {
    const row = this.db
      .prepare('SELECT id, title FROM conversations WHERE vault_id = ? AND id = ?')
      .get(vaultId, id);
    if (!row) throw missingConversation();
    return row;
  }

  get(vaultId: string, id: string): ConversationDetail {
    const conversation = this.find(vaultId, id);
    const rows = this.db
      .prepare(
        `
        SELECT id, role, status, content, scope_json, sources_json, meta_json, created_at
        FROM messages WHERE conversation_id = ? ORDER BY id
      `,
      )
      .all(id);
    try {
      return ConversationDetailSchema.parse({ ...conversation, messages: rows.map(decodeMessage) });
    } catch {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, '无法读取问答会话消息');
    }
  }

  assertExists(vaultId: string, id: string): void {
    this.find(vaultId, id);
  }

  rename(vaultId: string, id: string, title: string): void {
    const result = ConversationTitleSchema.safeParse(title);
    if (!result.success) throw new ZzError(ZZ_ERROR_CODES.ZZ_INVALID_INPUT, '问答会话标题无效');
    requireChange(
      this.db
        .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE vault_id = ? AND id = ?')
        .run(result.data, Date.now(), vaultId, id),
    );
  }

  delete(vaultId: string, id: string): void {
    requireChange(
      this.db.prepare('DELETE FROM conversations WHERE vault_id = ? AND id = ?').run(vaultId, id),
    );
  }

  clear(vaultId: string): number {
    return Number(
      this.db.prepare('DELETE FROM conversations WHERE vault_id = ?').run(vaultId).changes,
    );
  }

  history(vaultId: string, id: string): { question: string; answer: string }[] {
    this.find(vaultId, id);
    // 每对消息在同一个写事务中连续插入，所以 assistant 的前一个 id 就是对应的问题。
    return this.db
      .prepare(
        `
        SELECT user.content AS question, assistant.content AS answer
        FROM messages AS assistant
        JOIN messages AS user ON user.id = assistant.id - 1
          AND user.conversation_id = assistant.conversation_id
        WHERE assistant.conversation_id = ?
          AND assistant.role = 'assistant' AND assistant.status = 'done'
          AND user.role = 'user' AND user.status = 'done'
        ORDER BY assistant.id DESC LIMIT ?
      `,
      )
      .all(id, ASK_HISTORY_MAX_TURNS)
      .reverse()
      .map((row) => ({ question: String(row.question), answer: String(row.answer) }));
  }

  appendTurn(vaultId: string, id: string, turn: ConversationTurn): number {
    const { question, answer, status } = turn;
    const details = turnDetailsSchema.safeParse({
      scope: turn.scope,
      sources: turn.sources,
      meta: turn.meta,
    });
    if (!details.success) {
      throw new ZzError(ZZ_ERROR_CODES.ZZ_INTERNAL_ERROR, '问答会话消息内容无效');
    }
    const { scope, sources, meta } = details.data;
    const now = Date.now();
    const title = Array.from(question.trim()).slice(0, 30).join('');
    return transaction(this.db, () => {
      requireChange(
        this.db
          .prepare(
            `
            UPDATE conversations
            SET title = CASE WHEN title = ''
              AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = conversations.id)
              THEN ? ELSE title END, updated_at = ?
            WHERE vault_id = ? AND id = ?
          `,
          )
          .run(title, now, vaultId, id),
      );
      const insert = this.db.prepare(`
        INSERT INTO messages
          (conversation_id, role, status, content, scope_json, sources_json, meta_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insert.run(
        id,
        'user',
        'done',
        question,
        scope === null ? null : JSON.stringify(scope),
        null,
        null,
        now,
      );
      const assistant = insert.run(
        id,
        'assistant',
        status,
        status === 'failed' ? '' : answer.slice(0, MAX_OUTPUT),
        null,
        sources === null ? null : JSON.stringify(sources),
        meta === null ? null : JSON.stringify(meta),
        now,
      );
      return Number(assistant.lastInsertRowid);
    });
  }
}

export function openConversationStore(filename: string): ConversationStore {
  const { db, recovered } = openConversationDatabase(filename);
  return new SqliteConversationStore(db, recovered);
}
