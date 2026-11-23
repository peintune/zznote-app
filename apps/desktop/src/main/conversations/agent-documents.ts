import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  AgentDocumentSchema,
  AgentFormatSchema,
  ZZ_ERROR_CODES,
  ZzError,
  type AgentFormat,
} from '@zznote/shared';

export class AgentDocuments {
  constructor(private readonly db: DatabaseSync) {}

  prepare(
    conversationId: string,
    occurrence: string,
    title: string,
    markdown: string,
    formats: AgentFormat[],
  ): string {
    const existing = this.db
      .prepare('SELECT id FROM agent_documents WHERE conversation_id = ? AND occurrence = ?')
      .get(conversationId, occurrence);
    if (existing) return String(existing.id);
    const count = Number(
      this.db
        .prepare('SELECT count(*) AS total FROM agent_documents WHERE conversation_id = ?')
        .get(conversationId)?.total,
    );
    if (count >= 16)
      throw new ZzError(
        ZZ_ERROR_CODES.ZZ_INVALID_INPUT,
        '当前会话的成品已达到上限，请开启新会话。',
      );
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO agent_documents (id, conversation_id, occurrence, title, markdown, formats) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, conversationId, occurrence, title, markdown, JSON.stringify(formats));
    return id;
  }

  get(conversationId: string, id: string) {
    const row = this.db
      .prepare(
        'SELECT title, markdown, formats FROM agent_documents WHERE id = ? AND conversation_id = ?',
      )
      .get(id, conversationId);
    if (!row) throw new ZzError(ZZ_ERROR_CODES.ZZ_FILE_NOT_FOUND, '找不到此会话的成品。');
    const formats = AgentFormatSchema.array()
      .min(1)
      .max(AgentFormatSchema.options.length)
      .parse(JSON.parse(String(row.formats)));
    const bytes = new Map(
      this.db
        .prepare(
          'SELECT format, length(data) AS bytes FROM agent_document_files WHERE document_id = ?',
        )
        .all(id)
        .map((item) => [String(item.format), Number(item.bytes)]),
    );
    const document = AgentDocumentSchema.parse({
      kind: 'document',
      id,
      title: row.title,
      formats: formats.map((format) => ({
        format,
        status: bytes.has(format) ? 'ready' : 'failed',
        bytes: bytes.get(format) ?? 0,
      })),
    });
    return { document, markdown: String(row.markdown) };
  }

  listForTask(conversationId: string, taskId: string) {
    const prefix = `${taskId}:`;
    return this.db
      .prepare(
        'SELECT id FROM agent_documents WHERE conversation_id = ? AND substr(occurrence, 1, ?) = ? ORDER BY rowid DESC',
      )
      .all(conversationId, prefix.length, prefix)
      .map(({ id }) => this.get(conversationId, String(id)).document);
  }

  save(id: string, format: AgentFormat, data: Uint8Array): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO agent_document_files (document_id, format, data) VALUES (?, ?, ?)',
      )
      .run(id, format, data);
  }

  read(conversationId: string, id: string, format: AgentFormat): Uint8Array | null {
    const item = this.db
      .prepare(
        `SELECT f.data FROM agent_document_files AS f
      JOIN agent_documents AS d ON d.id = f.document_id WHERE d.id = ? AND d.conversation_id = ? AND f.format = ?`,
      )
      .get(id, conversationId, format);
    return item?.data instanceof Uint8Array ? item.data : null;
  }
}

export interface AgentDocumentTask {
  conversationId: string;
  taskId: string;
  store: AgentDocuments;
}
