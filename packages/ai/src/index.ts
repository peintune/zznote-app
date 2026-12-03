/**
 * @zznote/ai — AI 调用层（AI-01）。
 *
 * 分层：
 * - `endpoint.ts`：地址规范化与第一道安全边界（只允许 https / 本机 http）
 * - `thinking.ts`：按模型名控制 thinking 开关
 * - `errors.ts`：错误脱敏与归一（**绝不回传原始错误体**）
 * - `provider.ts`：真正发请求、解析流、处理超时与工具调用
 * - `settings.ts`：多 provider + 按用途分档 + 密钥加密存储
 * - `queue.ts`：并发 2 / 排队 8、优先级、可取消
 *
 * Prompt 注册表是 AI-03，deep 检索是 RET-02（见 docs/handbook/07-ai.md）。
 */

export { EndpointError, resolveEndpoint, resolveSystemOneEndpoint } from './endpoint';
export { describeError } from './errors';
export { IncompleteError, MAX_OUTPUT, MAX_WIRE, generate } from './provider';
export { OUTPUT_LIMIT_MESSAGE } from './stream-format';
export type { AiService, GenerateOptions, GenerateResult } from './provider';
export type { ChatMessage, RawToolCallDelta, ToolCall, ToolDefinition } from './types';
export { MAX_QUEUED, MAX_RUNNING, AiQueue } from './queue';
export type { AiJob, JobOutcome, Priority, QueueStatus } from './queue';
export {
  AiSettings,
  PROVIDER_KINDS,
  PURPOSES,
  canServe,
  validateKey,
  validateProvider,
} from './settings';
export type {
  ProviderConfig,
  ProviderKind,
  PublicSettings,
  Purpose,
  SafeStorageLike,
} from './settings';
export { thinkingParameters, thinkingSnapshot } from './thinking';
export {
  SYSTEMONE_CANDIDATE_CHARS,
  SYSTEMONE_MAX_CANDIDATES,
  SYSTEMONE_PROBE,
  SystemOneError,
  buildSystemOneBody,
  parseSystemOneScores,
  probeSystemOne,
  scoreWithSystemOne,
} from './systemone';
export type { SystemOneOptions, SystemOneProbeResult } from './systemone';
export {
  HOSTED_ENDPOINT,
  HOSTED_PROVIDER_ID,
  HOSTED_SERVICE,
  describeHostedError,
  isHostedProvider,
} from './hosted';
export type { HostedBalance } from './hosted';
export {
  BUILTIN_PRESETS,
  EDITING_PRESETS,
  FREE_CUSTOM_LIMIT,
  JsonOutputError,
  KNOWLEDGE_PRESETS,
  NO_EVIDENCE,
  PromptRegistry,
  PromptTemplateError,
  WRITING_PRESETS,
  checkShape,
  extractJson,
  parseJsonOutput,
  renderPrompt,
  schemaHint,
  templateVariables,
  validateTemplate,
} from './prompt';
export type { CustomPresetInput, PromptPreset } from './prompt';
export {
  SUMMARY_MIN_CHARS,
  WEIGHTS,
  countChars,
  findRelated,
  routeInbox,
  splitTitle,
  suggestTags,
  summarizeNote,
} from './organize';
export {
  ASK_HISTORY_ASSISTANT_CHARS,
  ASK_HISTORY_MAX_TURNS,
  ASK_HISTORY_TOTAL_CHARS,
  ASK_REWRITE_HISTORY_TURNS,
  ASK_REWRITE_MAX_CHARS,
  ASK_REWRITE_SHORT_QUESTION_CHARS,
  ASK_REWRITE_TIMEOUT_MS,
  askEmptyHintFor,
  askNotes,
  askTitleFor,
  citationCoverage,
  decideMode,
  parseCitations,
  parseIndexList,
  prepareAskHistory,
  renderEvidence,
  rewriteAskQuestion,
  segmentAnswer,
  shouldRewriteQuestion,
  splitSentences,
} from './ask';
export {
  AFTER_LIMIT,
  BEFORE_LIMIT,
  EditorAi,
  cleanCompletion,
  clipContext,
  describeEditorError,
  diffText,
  validateCompletion,
} from './editor';
export type {
  CompletionContext,
  DiffResult,
  DiffSegment,
  EditorAiOptions,
  EditorAiOutcome,
  EditorAiState,
} from './editor';
export type {
  AnswerSegment,
  AskDeps,
  AskEvidence,
  AskHistoryTurn,
  AskResult,
  AskRetrieval,
  AskRetriever,
  AskRewriteOptions,
  AskTrace,
  Citation,
  CitationSource,
} from './ask';
export type {
  RelatedCandidate,
  RelatedHit,
  RelatedInput,
  RelatedSignal,
  RouteDeps,
  RouteSuggestion,
  Suggestion,
  SummarizeDeps,
  TagSuggestDeps,
} from './organize';

/** 包名常量（`tests/workspace.test.ts` 用它验证 workspace 链接）。 */
export const PACKAGE_NAME = '@zznote/ai' as const;

export {
  generateHosted,
  generateHostedAgentTurn,
  HOSTED_INTERRUPTED_MESSAGE,
  HOSTED_UNAVAILABLE_MESSAGE,
} from './hosted-generate';
