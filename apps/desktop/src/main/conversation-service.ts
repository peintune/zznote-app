import path from 'node:path';

import { ConversationAsks } from './conversation-ask';
import { openConversationStore, type ConversationStore } from './conversations/store';

let store: ConversationStore | undefined;
let asks: ConversationAsks | undefined;
let unavailable = false;

export function initConversationService(userData: string): void {
  closeConversationService();
  unavailable = false;
  try {
    store = openConversationStore(path.join(userData, 'ai-conversations.sqlite'));
  } catch {
    // 权限/锁错误不应替换原始数据库，更不能阻止应用启动。
    store = openConversationStore(':memory:');
    unavailable = true;
  }
  asks = new ConversationAsks(store);
}

export function conversationStore(): ConversationStore {
  if (!store) throw new Error('会话存储尚未初始化。');
  return store;
}

export function conversationAsks(): ConversationAsks {
  if (!asks) throw new Error('会话服务尚未初始化。');
  return asks;
}

export function conversationStorageRecovered(): boolean {
  return store?.recovered ?? false;
}
export function conversationStorageUnavailable(): boolean {
  return unavailable;
}

export function closeConversationService(): void {
  store?.close();
  store = undefined;
  asks = undefined;
}
