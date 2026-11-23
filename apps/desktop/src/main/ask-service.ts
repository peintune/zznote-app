/**
 * 「问笔记」的主进程编排（AI-08）。
 *
 * 把三样东西串起来：检索（`@zznote/retrieval`）→ 生成（`@zznote/ai`）→ 引用解析。
 * `askNotes()` 已经做完后两步，这里负责**装配**与**无 Key 兜底**。
 *
 * ## 为什么在主进程自己开一个只读 indexer
 *
 * 索引 worker 持有 `VaultIndexer`，但**无法跨线程传对象**——deep 检索需要
 * 回调判定函数（`JudgeFn`），而函数不能序列化过 RPC。
 *
 * 两条路：
 * 1. 在 worker 里也放一份 AI 调用逻辑 → 密钥要跨线程传，违反「密钥只在主进程」；
 * 2. 主进程自己开一个**只读** `VaultIndexer` → 检索与生成都在主进程，worker
 *    继续独占写入。
 *
 * 选 2。SQLite 的 WAL 模式本来就支持多读一写，两个连接不冲突。
 *
 * ## 两档模式（关键设计）
 *
 * | 模式 | 触发条件 | 成本 | 输出 |
 * |---|---|---|---|
 * | `search` | 没配 AI，或用户主动选择 | 零 | 命中的段落 + 出处，无回答 |
 * | `answer` | 配了 AI | N 次判定 + 1 次生成 | 带 `[n]` 引用的回答 |
 *
 * 之所以要 `search` 档：这个功能的一半价值是**把相关段落找出来**。
 * 用户自己读也能得到答案，配 Key 是「更好的体验」，不是「能不能用」的开关。
 *
 * 但**必须让用户看清是哪一档**——把检索结果伪装成「AI 回答」是欺骗。
 */

import { askNotes, rewriteAskQuestion, type AskHistoryTurn, type CitationSource } from '@zznote/ai';
import {
  ZZ_ERROR_CODES,
  ZzError,
  plainNoteExcerpt,
  type AgentAction,
  type AgentWebSource,
  type AskScope,
} from '@zznote/shared';
import { DOCUMENT_KINDS, VaultIndexer, segmentTerms, type SearchScope } from '@zznote/index';

import { accountService } from './account-state';
import { runAssistant } from './agent-service';
import { aiSettings, generateText, hasAiProvider } from './ai-service';
import { beginAsk, type AskEmit, type AskTimings, type AskSession } from './ask-session';
import type { AgentCheckpoint } from './deep-agent-checkpoint';
import type { AgentDocumentTask } from './conversations/agent-documents';
import { knowledgeRetriever } from './knowledge-retriever';

/** 一次提问的结果（IPC 契约见 `shared/ipc.ts` 的 `ai.ask`）。 */
export interface AskOutcome {
  mode: 'search' | 'answer' | 'agent';
  answer: string;
  sources: CitationSource[];
  actions?: AgentAction[];
  webSources?: AgentWebSource[];
  trace: {
    degraded: boolean;
    hops: { hop: number; terms: string[]; candidates: number; added: number }[];
  };
  degraded: boolean;
  timings: AskTimings;
  rewritten: string | null;
}

/**
 * 把检索轨迹收窄成 IPC 契约的形状。
 *
 * `ai.ask` 的出参是 `.strict()` 的，只认 `hop/terms/candidates/added` 四个字段；
 * 而 `DeepRetriever` 的真实 trace 还带 `graphNeighbors`/`judgeCalls`/`missing`。
 * 原样透传会让**每一次**answer 档提问都在出参校验处失败（AI-10 的 E2E 抓到：
 * 此前这条路径从未在真实进程里跑通过，处理器又用 `as` 强转，类型检查看不出来）。
 *
 * 显式挑字段而不是放宽契约：检索内部的审计字段（判定次数、图谱邻居）
 * 不该顺手流到渲染进程。
 */
export function contractTrace(trace: {
  degraded: boolean;
  hops: { hop: number; terms: string[]; candidates: number; added: number }[];
}): AskOutcome['trace'] {
  return {
    degraded: trace.degraded,
    hops: trace.hops.map((item) => ({
      hop: item.hop,
      terms: item.terms,
      candidates: item.candidates,
      added: item.added,
    })),
  };
}

/** 每条片段最多多少字（侧栏宽度有限，太长用户也不读）。 */
const SNIPPET_CHARS = 400;

/**
 * 只读索引实例（按笔记库根目录缓存）。
 *
 * `open()` 会做「版本/指纹校验」，发现不一致时**可能触发重建**——那会与
 * worker 的写入打架。所以这里用 `peekStatus()` 之后直接读，不调 `open()`。
 */
let reader: { root: string; indexer: VaultIndexer } | null = null;

function readerFor(vaultRoot: string): VaultIndexer {
  if (reader && reader.root === vaultRoot) return reader.indexer;
  reader = { root: vaultRoot, indexer: new VaultIndexer({ vaultRoot }) };
  return reader.indexer;
}

/** 关闭只读实例（切换笔记库或退出时）。 */
export function closeAskReader(): void {
  reader = null;
}

/**
 * 从一段正文里截出「围绕命中词」的片段。
 *
 * 在文本里找第一个命中词的位置，往前取一点、往后取 `SNIPPET_CHARS` 字——
 * 比「从头截」有用得多（长段落的开头往往是标题与元信息）。
 *
 * 输入是**索引里存的块正文**，不读磁盘（理由见 `searchOnly`）。
 */
export function snippetFrom(text: string, terms: readonly string[]): string {
  const raw = plainNoteExcerpt(text);
  if (raw.length <= SNIPPET_CHARS) return raw;

  let at = -1;
  for (const term of terms) {
    const index = raw.indexOf(term);
    if (index >= 0 && (at < 0 || index < at)) at = index;
  }
  const start = Math.max(0, (at < 0 ? 0 : at) - 60);
  return (start > 0 ? '…' : '') + raw.slice(start, start + SNIPPET_CHARS).trim();
}

/**
 * 纯检索兜底：没有 AI 时把命中的段落列出来。
 *
 * 用 `QuickRetriever`（BM25）而不是退化版 deep：deep 需要判定模型，
 * 没有 Key 时本来就会降级成一跳词法扩展，绕一圈只是更慢。
 */
async function searchOnly(
  indexer: VaultIndexer,
  question: string,
  scope: SearchScope,
  timings: () => AskTimings,
  session: AskSession,
): Promise<AskOutcome> {
  const terms = segmentTerms(question).slice(0, 12);
  // 直接用 `searchFiles` 而不是 `QuickRetriever`：后者只返回路径，没有片段。
  // 片段必须取自**索引里存的正文**（`best.text`），不能再去读磁盘原文——
  // PDF/docx 等是二进制，当 UTF-8 读出来是文件结构字节（`2 0 obj << /Length 78 >>`），
  // 用户看到的就是乱码。索引里存的是抽出来的文字，对 Markdown 与二进制文档一视同仁。
  const hits = await indexer.searchFiles(question, 12, scope);
  session.signal.throwIfAborted();
  const paths = hits.map((hit) => hit.path);
  session.retrieval({ phase: 'candidate', hop: 0, paths });
  session.retrieval({ phase: 'selected', hop: 0, paths });

  const sources: CitationSource[] = hits.map((hit, index) => ({
    index: index + 1,
    path: hit.path,
    title: hit.title,
    // 行号恒为 0：需要块的起始行而 `Evidence` 只带 chunkId（AI-05 遗留项）。
    // 界面据此只跳到文件、不跳到行。
    line: 0,
    snippet: snippetFrom(hit.best.text, terms),
  }));

  return {
    mode: 'search',
    answer: '',
    sources,
    trace: {
      degraded: false,
      hops: [{ hop: 0, terms, candidates: hits.length, added: hits.length }],
    },
    degraded: false,
    timings: timings(),
    rewritten: null,
  };
}

/**
 * 把界面的范围翻译成检索范围。
 *
 * **默认只在文档类里找**（`includeCode` 缺省为 false）：笔记问答的对象是笔记，
 * 含代码的库里不加这条，命中的会是变量名（实测 24 条候选里 6~21 条是代码）。
 * 用户明确要找代码时才放开。
 *
 * 文件夹路径去掉结尾的 `/`：`'笔记/'` 与 `'笔记'` 是同一个意思，
 * 而 `inScope` 要求不带结尾斜杠（它自己会补）。
 */
export function toSearchScope(scope: AskScope | undefined): SearchScope {
  const folder = scope?.folder?.replace(/\/+$/, '');
  const selectedPage = /\.html?$/i.test(scope?.file ?? '');
  return {
    ...(scope?.includeCode || selectedPage ? {} : { kinds: DOCUMENT_KINDS }),
    ...(scope?.file ? { file: scope.file } : {}),
    ...(folder ? { folder } : {}),
  };
}

/** 问笔记的可选参数。 */
export interface AskOptions {
  forceSearch?: boolean;
  agent?: boolean;
  agentRun?: { binding: string; checkpoint: AgentCheckpoint; documents: AgentDocumentTask };
  /** 本次提问编号：有它才会流式推送并允许取消（AI-11）。 */
  requestId?: string;
  /** 推送进度的函数（生产环境是 `webContents.send`）。 */
  emit?: AskEmit;
  /** 问答范围（AI-12）。 */
  scope?: AskScope;
  /** 仅由主进程从会话存储读入；IPC 不接受历史。 */
  history?: readonly AskHistoryTurn[];
}

/** 问笔记。 */
export async function ask(
  vaultRoot: string,
  question: string,
  options: AskOptions = {},
): Promise<AskOutcome> {
  if (!options.forceSearch && hasAiProvider()) {
    const settings = aiSettings()?.public();
    const builtin =
      settings &&
      (settings.routing.chat === 'hosted' ||
        !settings.providers.some((provider) => provider.kind === 'chat'));
    if (builtin && !accountService()?.hostedToken())
      throw new ZzError('ZZ_AI_SIGNIN_REQUIRED', '请先邮箱登录或注册。');
  }
  const trimmed = question.trim();
  if (trimmed === '') throw new Error('请输入问题。');
  const indexer = readerFor(vaultRoot);
  const session = beginAsk(options.requestId, options.emit ?? (() => undefined));
  const searchScope = toSearchScope(options.scope);

  try {
    if (options.agent && !options.forceSearch && hasAiProvider()) {
      session.stage('generate');
      let trace: AskOutcome['trace'] = { degraded: false, hops: [] };
      let retriever: Awaited<ReturnType<typeof knowledgeRetriever>> | undefined;
      const result = await runAssistant({
        root: vaultRoot,
        question: trimmed,
        history: options.history ?? [],
        scope: options.scope,
        signal: session.signal,
        binding: options.agentRun?.binding,
        checkpoint: options.agentRun?.checkpoint,
        documents: options.agentRun?.documents,
        onPlan: session.plan,
        onText: session.text,
        async searchNotes(query, mode, reserveCall) {
          session.stage('retrieve');
          try {
            let matches;
            if (mode === 'deep') {
              retriever ??= await knowledgeRetriever(indexer, searchScope, session, reserveCall);
              const found = await retriever.retrieve(query);
              trace = contractTrace(found.trace);
              matches = found.evidence.slice(0, 5);
            } else {
              const hits = await indexer.searchFiles(query, 5, searchScope);
              matches = hits.map((hit) => ({ ...hit, text: hit.best.text }));
              const paths = matches.map((match) => match.path);
              session.retrieval({ phase: 'candidate', hop: 0, paths });
              session.retrieval({ phase: 'selected', hop: 0, paths });
            }
            session.signal.throwIfAborted();
            const terms = segmentTerms(query).slice(0, 12);
            return matches.map((match, index) => ({
              index: index + 1,
              path: match.path,
              title: match.title,
              line: 0,
              snippet: snippetFrom(match.text, terms),
            }));
          } finally {
            session.stage('generate');
          }
        },
      });
      session.text(result.answer);
      return {
        ...result,
        mode: 'agent',
        trace,
        degraded: trace.degraded,
        timings: session.finish(),
        rewritten: null,
      };
    }
    session.stage('retrieve');
    if (options.forceSearch || !hasAiProvider()) {
      const result = await searchOnly(
        indexer,
        trimmed,
        searchScope,
        () => session.finish(),
        session,
      );
      session.signal.throwIfAborted();
      return result;
    }

    const rewritten = await session.trackRewrite(() =>
      rewriteAskQuestion(trimmed, {
        history: options.history ?? [],
        generate: (messages, signal) => generateText(messages, 'chat', { signal }),
        signal: session.signal,
      }),
    );
    session.signal.throwIfAborted();

    const retriever = await knowledgeRetriever(indexer, searchScope, session);
    const result = await askNotes(trimmed, {
      history: options.history ?? [],
      retrievalQuestion: rewritten ?? trimmed,
      retriever,
      generate: (messages) => {
        session.signal.throwIfAborted();
        // 检索结束、开始生成：界面据此从「正在检索」切到「正在生成」。
        session.stage('generate');
        return generateText(messages, 'chat', {
          signal: session.signal,
          onText: (full) => session.text(full),
        });
      },
    });

    session.signal.throwIfAborted();

    return {
      mode: 'answer',
      answer: result.answer,
      sources: result.sources,
      trace: contractTrace(result.trace),
      degraded: result.degraded,
      timings: session.finish(),
      rewritten,
    };
  } catch (error) {
    if (session.signal.aborted) throw new ZzError(ZZ_ERROR_CODES.ZZ_AI_CANCELLED, '已取消。');
    throw error;
  } finally {
    // 正常返回时 `finish()` 已调用；这里兜底异常与取消路径，保证登记被清掉。
    session.finish();
  }
}
