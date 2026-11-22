import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { ChatMessage, SafeStorageLike } from '@zznote/ai';
import { VaultIndexer } from '@zznote/index';
import { ZZ_ERROR_CODES } from '@zznote/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { aiSettings, closeAiService, initAiService } from '../src/main/ai-service';
import { ask, closeAskReader } from '../src/main/ask-service';
import { cancelAsk } from '../src/main/ask-session';

const CHAT_ENDPOINT = 'http://localhost:3001/v1/chat/completions';
const JUDGE_ENDPOINT = 'http://localhost:3002/v1/systemone';
const NOTE = '冷杉同步.md';
const EVIDENCE = '冷杉同步任务的周期是四十五秒。';
const ORIGINAL = '它呢？';
const REWRITTEN = '冷杉同步任务多久运行一次？';
const ANSWER = '冷杉同步任务每四十五秒运行一次[1]。';
const HISTORY = [{ question: '要查哪项任务？', answer: '要查冷杉同步任务[7]。' }];

const roots: string[] = [];
const storage: SafeStorageLike = {
  isEncryptionAvailable: () => false,
  encryptString: () => {
    throw new Error('安全存储未启用。');
  },
  decryptString: () => {
    throw new Error('安全存储未启用。');
  },
};

afterEach(() => {
  closeAskReader();
  closeAiService();
  vi.unstubAllGlobals();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function makeVault(withChat = true): Promise<string> {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-ask-conv-flow-'));
  roots.push(root);
  const vault = path.join(root, 'vault');
  mkdirSync(vault);
  writeFileSync(path.join(vault, NOTE), `# 冷杉同步\n\n${EVIDENCE}\n`);
  await new VaultIndexer({ vaultRoot: vault }).reindexAll();

  await initAiService(path.join(root, 'settings'), storage);
  const settings = aiSettings()!;
  if (withChat) {
    await settings.saveProvider({
      provider: {
        id: 'chat',
        endpoint: CHAT_ENDPOINT,
        model: 'mock-chat',
        stream: false,
        timeout: 30,
      },
    });
  }
  await settings.saveProvider({
    provider: {
      id: 'jev',
      endpoint: JUDGE_ENDPOINT,
      model: 'mock-jev',
      stream: false,
      timeout: 30,
      kind: 'systemone',
    },
  });
  await settings.setRouting({ judge: 'jev', ...(withChat ? { chat: 'chat' } : {}) });
  return vault;
}

function chatResponse(content: string): Response {
  return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
}

function stubProviders() {
  const chatRequests: ChatMessage[][] = [];
  const judgeRequests: { business_action: string; candidates: Record<string, string> }[] = [];
  const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
    const body = JSON.parse(String(init?.body)) as { messages: ChatMessage[]; state: string };
    if (input === CHAT_ENDPOINT) {
      const { messages } = body;
      chatRequests.push(messages);
      return chatResponse(messages[0]?.content.includes('独立问题') ? REWRITTEN : ANSWER);
    }
    if (input === JUDGE_ENDPOINT) {
      const state = JSON.parse(body.state) as (typeof judgeRequests)[number];
      judgeRequests.push(state);
      const answers = Object.fromEntries(
        Object.keys(state.candidates).map((id) => [id, { type: 'noul', noul: 0.9 }]),
      );
      return Response.json({ answers });
    }
    throw new Error(`非预期模型端点：${String(input)}`);
  });
  vi.stubGlobal('fetch', mockFetch);
  return { chatRequests, judgeRequests, mockFetch };
}

describe('多轮问答主进程编排', () => {
  it('JEV 判定启用时，改写和回答走聊天，检索与 JEV 使用改写后的问题', async () => {
    const vault = await makeVault();
    const { chatRequests, judgeRequests, mockFetch } = stubProviders();

    const answer = await ask(vault, ORIGINAL, { history: HISTORY });

    expect(answer).toMatchObject({
      mode: 'answer',
      answer: ANSWER,
      rewritten: REWRITTEN,
      degraded: false,
    });
    expect(answer.sources).toEqual([
      expect.objectContaining({ path: NOTE, snippet: expect.stringContaining(EVIDENCE) }),
    ]);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(CHAT_ENDPOINT);
    expect(mockFetch.mock.calls.at(-1)?.[0]).toBe(CHAT_ENDPOINT);
    expect(judgeRequests.length).toBeGreaterThan(0);
    expect(judgeRequests.map((request) => request.business_action)).toEqual(
      Array.from({ length: judgeRequests.length }, () => REWRITTEN),
    );
    expect(Object.values(judgeRequests[0]!.candidates)).toContainEqual(
      expect.stringContaining(EVIDENCE),
    );
    expect(chatRequests).toHaveLength(2);
    expect(chatRequests[0]?.at(-1)?.content).toContain(ORIGINAL);
    expect(chatRequests[1]?.at(-1)).toMatchObject({
      role: 'user',
      content: expect.stringContaining(`问题：${ORIGINAL}`),
    });
    expect(chatRequests[1]?.at(-1)?.content).not.toContain(REWRITTEN);
    expect(chatRequests[1]?.[2]).toEqual({ role: 'assistant', content: '要查冷杉同步任务。' });
  });

  it('首轮短问题直接交给检索与判定，聊天仅生成回答', async () => {
    const vault = await makeVault();
    const { chatRequests, judgeRequests } = stubProviders();

    const result = await ask(vault, REWRITTEN);

    expect(result).toMatchObject({ mode: 'answer', answer: ANSWER, rewritten: null });
    expect(judgeRequests[0]?.business_action).toBe(REWRITTEN);
    expect(chatRequests).toHaveLength(1);
    expect(chatRequests[0]?.at(-1)?.content).toContain(`问题：${REWRITTEN}`);
  });

  it.each([
    { condition: '强制纯检索', withChat: true, forceSearch: true },
    { condition: '只配置 JEV 并强制纯检索', withChat: false, forceSearch: true },
  ])('$condition 时直接检索，不发模型请求', async ({ withChat, forceSearch }) => {
    const vault = await makeVault(withChat);
    const { mockFetch } = stubProviders();

    const result = await ask(vault, REWRITTEN, { history: HISTORY, forceSearch });

    expect(result).toMatchObject({ mode: 'search', answer: '', rewritten: null });
    expect(result.sources).toEqual([expect.objectContaining({ path: NOTE })]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('只配 JEV 时问答默认内置 AI，未登录先拒绝且不发送模型请求', async () => {
    const vault = await makeVault(false);
    const { mockFetch } = stubProviders();
    await expect(ask(vault, REWRITTEN)).rejects.toMatchObject({ code: 'ZZ_AI_SIGNIN_REQUIRED' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('改写请求开始后取消会中止网络请求并返回 ZZ_AI_CANCELLED', async () => {
    const vault = await makeVault();
    const requestId = 'cancel-rewrite';
    let cancelled = false;
    const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
      cancelled = cancelAsk(requestId);
      init?.signal?.throwIfAborted();
      return chatResponse(REWRITTEN);
    });
    vi.stubGlobal('fetch', mockFetch);

    await expect(ask(vault, ORIGINAL, { history: HISTORY, requestId })).rejects.toMatchObject({
      code: ZZ_ERROR_CODES.ZZ_AI_CANCELLED,
    });
    expect(cancelled).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [endpoint, init] = mockFetch.mock.calls[0]!;
    expect(endpoint).toBe(CHAT_ENDPOINT);
    expect(init?.signal?.aborted).toBe(true);
    expect(cancelAsk(requestId)).toBe(false);
  });

  it('生成服务在取消后仍返回完整回答时丢弃结果', async () => {
    const vault = await makeVault();
    const requestId = 'cancel-late-answer';
    const { mockFetch } = stubProviders();
    const respond = mockFetch.getMockImplementation()!;
    let cancellationAccepted = false;
    mockFetch.mockImplementation((input, init) => {
      // 传输层仍交付完整的 HTTP 200 响应，与取消同时完成。
      if (input === CHAT_ENDPOINT) cancellationAccepted = cancelAsk(requestId);
      return respond(input, init);
    });

    await expect(ask(vault, REWRITTEN, { requestId })).rejects.toMatchObject({
      code: ZZ_ERROR_CODES.ZZ_AI_CANCELLED,
    });
    expect(cancellationAccepted).toBe(true);
    expect(cancelAsk(requestId)).toBe(false);
  });

  it('纯检索在取消后仍命中时丢弃结果', async () => {
    const vault = await makeVault();
    const requestId = 'cancel-local-search';
    let cancellationAccepted = false;

    await expect(
      ask(vault, REWRITTEN, {
        requestId,
        forceSearch: true,
        emit: () => {
          cancellationAccepted = cancelAsk(requestId);
        },
      }),
    ).rejects.toMatchObject({ code: ZZ_ERROR_CODES.ZZ_AI_CANCELLED });
    expect(cancellationAccepted).toBe(true);
    expect(cancelAsk(requestId)).toBe(false);
  });
});
