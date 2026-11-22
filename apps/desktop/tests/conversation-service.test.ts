import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import {
  closeConversationService,
  conversationStorageRecovered,
  conversationStorageUnavailable,
  conversationStore,
  initConversationService,
} from '../src/main/conversation-service';

const roots: string[] = [];
afterEach(() => {
  closeConversationService();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-conversation-service-'));
  roots.push(root);
  return root;
}

it('损坏恢复标记可重复读取，重启后复位且保留原库', () => {
  const root = fixture();
  writeFileSync(path.join(root, 'ai-conversations.sqlite'), 'corrupt database');
  initConversationService(root);
  expect(conversationStorageRecovered()).toBe(true);
  expect(conversationStorageRecovered()).toBe(true);
  expect(conversationStorageUnavailable()).toBe(false);
  expect(readdirSync(root).some((name) => name.includes('.corrupt-'))).toBe(true);
  const id = conversationStore().create('vault-a');
  initConversationService(root);
  expect(conversationStorageRecovered()).toBe(false);
  expect(conversationStore().get('vault-a', id).messages).toEqual([]);
});

it('无法开库时使用临时会话并给出不可持久化标记，保留原路径', () => {
  const root = fixture();
  const blocked = path.join(root, 'ai-conversations.sqlite');
  mkdirSync(blocked);
  initConversationService(root);
  expect(conversationStorageUnavailable()).toBe(true);
  expect(conversationStorageRecovered()).toBe(false);
  const id = conversationStore().create('vault-a');
  expect(conversationStore().get('vault-a', id).messages).toEqual([]);
  expect(readdirSync(root)).toEqual(['ai-conversations.sqlite']);
  initConversationService(root);
  expect(conversationStore().list('vault-a')).toEqual([]);
});
