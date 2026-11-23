import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openConversationStore, type ConversationTurn } from '../src/main/conversations/store';

const TURN = {
  question: '怎样定位缓存？',
  answer: '看索引。[1]',
  status: 'done',
  scope: { folder: '工程', includeCode: false },
  sources: [{ index: 1, path: '工程/索引.md', title: '索引', line: 3, snippet: '看索引' }],
  meta: {
    mode: 'answer',
    degraded: false,
    rewritten: null,
    timings: {
      totalMs: 5,
      retrieveMs: 1,
      judgeCalls: 0,
      judgeMs: 0,
      generateMs: 4,
      firstTokenMs: 3,
    },
    trace: { degraded: false, hops: [{ hop: 0, terms: ['缓存'], candidates: 1, added: 0 }] },
  },
} satisfies ConversationTurn;

describe('问答会话存储', () => {
  const vault = 'vault-a';
  let directory: string;
  let filename: string;
  let store: ReturnType<typeof openConversationStore> | undefined;

  function open(): ReturnType<typeof openConversationStore> {
    store?.close();
    store = undefined;
    store = openConversationStore(filename);
    return store;
  }

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'zz-conversations-'));
    filename = path.join(directory, 'ai-conversations.sqlite');
  });

  afterEach(() => {
    store?.close();
    store = undefined;
    rmSync(directory, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('upgrades existing version-one conversations and commits an Agent reply with its checkpoint removal', () => {
    const initial = open();
    const id = initial.create(vault);
    initial.appendTurn(vault, id, TURN);
    initial.close();
    store = undefined;
    const old = new DatabaseSync(filename);
    old.exec(
      'DROP TABLE agent_document_files; DROP TABLE agent_documents; DROP TABLE agent_runs; PRAGMA user_version = 1',
    );
    old.close();

    const migrated = open();
    expect(migrated.get(vault, id).messages).toHaveLength(2);
    const pending = migrated.startAgentRun(vault, id, '继续任务', null, 'original-model');
    migrated.saveAgentCheckpoint(pending.task.id, Uint8Array.of(1, 2, 3));
    const reopened = open();
    expect(reopened.get(vault, id).pendingAgent).toEqual(pending.task);
    expect(reopened.getAgentRun(vault, id)?.checkpoint).toEqual(Uint8Array.of(1, 2, 3));
    expect(() => reopened.appendTurn(vault, id, TURN, 'wrong-run')).toThrow();
    expect(reopened.get(vault, id).messages).toHaveLength(2);
    reopened.appendTurn(vault, id, TURN, pending.task.id);
    expect(reopened.get(vault, id).messages).toHaveLength(4);
    expect(reopened.getAgentRun(vault, id)).toBeNull();
  });

  it('重开后保留会话和每条消息的范围、引用与元数据', () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    const initial = open();
    const id = initial.create(vault);
    expect(initial.list(vault)).toEqual([{ id, title: '', updatedAt: 100, messageCount: 0 }]);
    expect(initial.get(vault, id)).toEqual({ id, title: '', messages: [] });

    vi.mocked(Date.now).mockReturnValue(200);
    const answerId = initial.appendTurn(vault, id, TURN);
    const reopened = open();
    expect(reopened.recovered).toBe(false);
    expect(reopened.list(vault)).toEqual([
      { id, title: '怎样定位缓存？', updatedAt: 200, messageCount: 2 },
    ]);
    expect(reopened.get(vault, id)).toEqual({
      id,
      title: '怎样定位缓存？',
      messages: [
        {
          id: answerId - 1,
          role: 'user',
          status: 'done',
          content: '怎样定位缓存？',
          scope: TURN.scope,
          sources: null,
          meta: null,
          createdAt: 200,
        },
        {
          id: answerId,
          role: 'assistant',
          status: 'done',
          content: '看索引。[1]',
          scope: null,
          sources: TURN.sources,
          meta: TURN.meta,
          createdAt: 200,
        },
      ],
    });
  });

  it('使用首问前 30 个字作为标题，保留手动改名并按更新时间排序', () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    const db = open();
    const manual = db.create(vault);
    expect(db.rename(vault, manual, '会话甲')).toBeUndefined();

    vi.mocked(Date.now).mockReturnValue(200);
    const suggested = db.create(vault);
    const shortTitle = '甲乙丙丁戊己庚辛壬癸'.repeat(2) + '甲乙丙丁戊己庚辛壬🌿';
    db.appendTurn(vault, suggested, { ...TURN, question: `  ${shortTitle}超出标题  ` });
    db.appendTurn(vault, suggested, TURN);
    expect(db.list(vault).map((row) => row.title)).toEqual([shortTitle, '会话甲']);

    vi.mocked(Date.now).mockReturnValue(300);
    db.appendTurn(vault, manual, TURN);
    expect(db.list(vault).map((row) => row.title)).toEqual(['会话甲', shortTitle]);
    vi.mocked(Date.now).mockReturnValue(400);
    db.rename(vault, suggested, '会话乙');
    expect(db.list(vault).map((row) => row.title)).toEqual(['会话乙', '会话甲']);
  });

  it('隔离笔记库的读取、写入、删除与清空', () => {
    const db = open();
    const other = 'vault-b';
    const id = db.create(vault);
    db.appendTurn(vault, id, TURN);
    const otherId = db.create(other);

    expect(db.list(other).map((row) => row.id)).toEqual([otherId]);
    expect(() => db.get(other, id)).toThrow();
    expect(() => db.history(other, id)).toThrow();
    expect(() => db.rename(other, id, '另一个笔记库')).toThrow();
    expect(() => db.delete(other, id)).toThrow();
    expect(() => db.appendTurn(other, id, TURN)).toThrow();
    expect(db.clear(other)).toBe(1);
    expect(db.clear(other)).toBe(0);
    expect(db.list(vault)).toMatchObject([{ id, title: '怎样定位缓存？', messageCount: 2 }]);
    expect(db.list(other)).toEqual([]);
    expect(() => db.get(other, otherId)).toThrow();
  });

  it('助手消息写入失败时回滚用户消息、时间和标题，可再次提交', () => {
    const db = open();
    const id = db.create(vault);
    const before = db.list(vault);
    const connection = new DatabaseSync(filename);
    try {
      connection.exec(`
        CREATE TRIGGER fail_assistant_insert BEFORE INSERT ON messages
        WHEN NEW.role = 'assistant'
        BEGIN
          SELECT RAISE(ABORT, 'test failure');
        END;
      `);
      expect(() => db.appendTurn(vault, id, TURN)).toThrow();
      expect(db.list(vault)).toEqual(before);
      expect(db.get(vault, id).messages).toEqual([]);

      connection.exec('DROP TRIGGER fail_assistant_insert');
      db.appendTurn(vault, id, TURN);
      expect(db.get(vault, id).messages.map((message) => message.role)).toEqual([
        'user',
        'assistant',
      ]);
    } finally {
      connection.close();
    }
  });

  it('保留取消与失败状态，只将完整的问答对送回历史', () => {
    const db = open();
    const id = db.create(vault);
    expect(db.history(vault, id)).toEqual([]);
    db.appendTurn(vault, id, { ...TURN, question: '第一问', answer: '第一答' });
    db.appendTurn(vault, id, {
      question: '取消问',
      answer: '部分答案',
      status: 'cancelled',
      scope: null,
      sources: null,
      meta: null,
    });
    db.appendTurn(vault, id, { ...TURN, question: '失败问', answer: '错误响应', status: 'failed' });
    db.appendTurn(vault, id, { ...TURN, question: '第四问', answer: '第四答' });
    expect(
      db.get(vault, id).messages.map(({ role, status, content }) => [role, status, content]),
    ).toEqual([
      ['user', 'done', '第一问'],
      ['assistant', 'done', '第一答'],
      ['user', 'done', '取消问'],
      ['assistant', 'cancelled', '部分答案'],
      ['user', 'done', '失败问'],
      ['assistant', 'failed', ''],
      ['user', 'done', '第四问'],
      ['assistant', 'done', '第四答'],
    ]);
    expect(db.history(vault, id)).toEqual([
      { question: '第一问', answer: '第一答' },
      { question: '第四问', answer: '第四答' },
    ]);
  });

  it('将保存的助手回答限制在 64,000 字符', () => {
    const db = open();
    const id = db.create(vault);
    db.appendTurn(vault, id, { ...TURN, answer: '甲'.repeat(64_000) + '乙' });
    expect(db.history(vault, id)).toEqual([
      { question: '怎样定位缓存？', answer: '甲'.repeat(64_000) },
    ]);
  });

  it('只读取最近六对完整历史并保持时间顺序', () => {
    const db = open();
    const id = db.create(vault);
    for (let i = 0; i < 8; i++) {
      db.appendTurn(vault, id, { ...TURN, question: `问题${i}`, answer: `回答${i}` });
    }
    expect(db.history(vault, id)).toEqual(
      Array.from({ length: 6 }, (_, i) => ({ question: `问题${i + 2}`, answer: `回答${i + 2}` })),
    );
    expect(db.get(vault, id).messages).toHaveLength(16);
  });

  it('删除、清空后数据库文件找不到原始消息', () => {
    const db = open();
    const question = 'delete-exact-text-marker';
    const answer = 'delete-large-answer-marker';
    const retained = 'clear-exact-text-marker';
    const first = db.create(vault);
    db.appendTurn(vault, first, { ...TURN, question, answer: answer.repeat(400) });
    const second = db.create(vault);
    db.appendTurn(vault, second, { ...TURN, question: retained });

    expect(readFileSync(filename).includes(question)).toBe(true);
    expect(readFileSync(filename).includes(answer)).toBe(true);
    expect(db.delete(vault, first)).toBeUndefined();
    expect(() => db.get(vault, first)).toThrow();
    expect(readFileSync(filename).includes(question)).toBe(false);
    expect(readFileSync(filename).includes(answer)).toBe(false);
    expect(readFileSync(filename).includes(retained)).toBe(true);
    expect(db.clear(vault)).toBe(1);
    expect(readFileSync(filename).includes(retained)).toBe(false);
    expect(readdirSync(directory)).toEqual(['ai-conversations.sqlite']);
  });

  it('保留损坏文件原字节并重建空库，只在重建当次标记 recovered', () => {
    const original = Buffer.from('invalid sqlite bytes');
    writeFileSync(filename, original);

    expect(open().recovered).toBe(true);
    expect(store?.list(vault)).toEqual([]);
    const backup = readdirSync(directory).find((file) => /\.sqlite\.corrupt-\d+$/.test(file));
    expect(backup).toBeDefined();
    expect(readFileSync(path.join(directory, backup!))).toEqual(original);

    const id = store!.create(vault);
    const reopened = open();
    expect(reopened.recovered).toBe(false);
    expect(reopened.get(vault, id).messages).toEqual([]);
  });

  it('遇到未来版本的会话库时保留现有库', () => {
    const db = new DatabaseSync(filename);
    db.exec('PRAGMA user_version = 99');
    db.close();
    const original = readFileSync(filename);

    expect(() => open()).toThrow();
    expect(readFileSync(filename)).toEqual(original);
    expect(readdirSync(directory)).toEqual(['ai-conversations.sqlite']);
  });
});
