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

import {
  askNotes,
  rewriteAskQuestion,
  scoreWithSystemOne,
  type AskHistoryTurn,
  type CitationSource,
} from '@zznote/ai';
import { ZZ_ERROR_CODES, ZzError } from '@zznote/shared';
import {
  DOCUMENT_KINDS,
  VaultIndexer,
  ZH_STOPWORDS,
  EN_STOPWORDS,
  segmentTerms,
  type SearchScope,
} from '@zznote/index';
import { DeepRetriever } from '@zznote/retrieval';

import { accountService } from './account-state';
import { aiSettings, generateText, hasAiProvider, systemOneTarget } from './ai-service';
import { beginAsk, type AskEmit, type AskTimings, type AskSession } from './ask-session';
import { createAiJudge } from './retrieval/ai-judge';
import { SYSTEMONE_THRESHOLD, createSystemOneJudge } from './retrieval/systemone-judge';

/** 一次提问的结果（IPC 契约见 `shared/ipc.ts` 的 `ai.ask`）。 */
export interface AskOutcome {
  mode: 'search' | 'answer';
  answer: string;
  sources: CitationSource[];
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
 * 分词器（deep 检索要的 `Segmenter` 契约）。
 *
 * 必须是**与建索引同一个实现**（手册 03 / ADR 0005）：索引里存的是
 * `segmentTerms()` 的输出，检索时用别的分词器切词就对不上。
 */
const SEGMENTER = {
  segment: segmentTerms,
  stopwords: new Set([...ZH_STOPWORDS, ...EN_STOPWORDS]),
};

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
  const raw = text.trim();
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

/** 界面传来的范围（`ai.ask` 契约的 `scope`）。 */
export interface AskScope {
  file?: string | undefined;
  folder?: string | undefined;
  includeCode?: boolean | undefined;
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
  return {
    ...(scope?.includeCode ? {} : { kinds: DOCUMENT_KINDS }),
    ...(scope?.file ? { file: scope.file } : {}),
    ...(folder ? { folder } : {}),
  };
}

/** 问笔记的可选参数。 */
export interface AskOptions {
  forceSearch?: boolean;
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

    /*
      判定器**每次提问新建一个**：它内部有熔断状态（服务不可用时后续判定直接失败，
      不再逐个等超时），挂在实例上才不会把上一次提问的故障带进这一次。
      判定走 `judge` 用途：`routing.judge` 可以指向便宜模型，这是省钱的关键。
    */
    /*
      判定器按判定服务的**类型**二选一（AI-14）：
      - `systemone`（JEV）：专用打分接口，只回 0–1 的分数；
      - 其余：聊天模型按 `judge_evidence` 预设输出 JSON。
      两者满足同一个 `JudgeFn`，检索层不知道区别。
    */
    const jev = await systemOneTarget();
    const judge = jev
      ? createSystemOneJudge({
          target: jev,
          // 与聊天判定一样计入「判定耗时」、推送「正在判定」阶段，并随取消中断。
          score: (scoreOptions) =>
            session.trackJudge(() =>
              scoreWithSystemOne({ ...scoreOptions, signal: session.signal }),
            ),
        })
      : createAiJudge({
          generate: (messages, generateOptions) =>
            session.trackJudge(() =>
              generateText(messages, 'judge', {
                ...generateOptions,
                // 用户取消时判定请求也要停，否则取消后还在后台烧 token。
                signal: session.signal,
              }),
            ),
        });
    const retriever = new DeepRetriever(indexer, judge, SEGMENTER);
    const result = await askNotes(trimmed, {
      history: options.history ?? [],
      retrievalQuestion: rewritten ?? trimmed,
      // `DeepRetriever.retrieve` 多一个 options 参数；`askNotes` 只传问题。
      retriever: {
        retrieve: (q) =>
          retriever.retrieve(q, {
            signal: session.signal,
            scope: searchScope,
            onProgress: (event) => session.retrieval(event),
            // JEV 的分数与聊天判定的分数不是一个量纲：入选门槛按判定器取（用户定为 0.5）。
            ...(jev ? { budget: { threshold: SYSTEMONE_THRESHOLD } } : {}),
          }),
      },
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
