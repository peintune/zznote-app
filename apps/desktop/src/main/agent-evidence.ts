import { isToolMessage, type BaseMessage } from '@langchain/core/messages';
import type { CitationSource } from '@zznote/ai';
import {
  AgentPathSchema,
  type AgentAction,
  type AgentFormat,
  type AgentWebSource,
  type AskScope,
} from '@zznote/shared';

export type IndexedWebSource = AgentWebSource & { index: number };
export interface AgentEvidence {
  sources: CitationSource[];
  webSources: IndexedWebSource[];
  actions: AgentAction[];
  requestedFormats: AgentFormat[];
  formatPlanReplaced?: boolean;
}

export type ToolObservation = [content: string, evidence: Partial<AgentEvidence>];
export const toolOutput = { responseFormat: 'content_and_artifact' as const };

export function observe(content: unknown, evidence: Partial<AgentEvidence> = {}): ToolObservation {
  return [JSON.stringify(content), evidence];
}

export function evidenceFrom(messages: BaseMessage[]): AgentEvidence {
  const notes = new Map<number, CitationSource>();
  const web = new Map<number, IndexedWebSource>();
  const actions: AgentAction[] = [];
  const requestedFormats = new Set<AgentFormat>();
  let formatPlanReplaced = false;
  for (const message of messages) {
    if (!isToolMessage(message) || !message.artifact || typeof message.artifact !== 'object')
      continue;
    const item = message.artifact as Partial<AgentEvidence>;
    for (const source of item.sources ?? []) notes.set(source.index, source);
    for (const source of item.webSources ?? []) web.set(source.index, source);
    for (const action of item.actions ?? []) {
      const index =
        action.kind === 'document'
          ? actions.findIndex(
              (existing) => existing.kind === 'document' && existing.id === action.id,
            )
          : -1;
      if (index >= 0) actions[index] = action;
      else actions.push(action);
    }
    if (item.formatPlanReplaced) {
      requestedFormats.clear();
      formatPlanReplaced = true;
    }
    for (const format of item.requestedFormats ?? []) requestedFormats.add(format);
  }
  return {
    sources: [...notes.values()].sort((left, right) => left.index - right.index),
    webSources: [...web.values()].sort((left, right) => left.index - right.index),
    actions,
    requestedFormats: [...requestedFormats],
    ...(formatPlanReplaced ? { formatPlanReplaced } : {}),
  };
}

export function inScope(relPath: string, scope: AskScope | undefined): boolean {
  if (scope?.file) return scope.file === relPath;
  return !scope?.folder || relPath === scope.folder || relPath.startsWith(`${scope.folder}/`);
}

export function recordNotes(
  evidence: AgentEvidence,
  hits: CitationSource[],
  scope: AskScope | undefined,
) {
  const added: CitationSource[] = [];
  const matches = hits.flatMap((hit) => {
    if (!AgentPathSchema.safeParse(hit.path).success || !inScope(hit.path, scope)) return [];
    const existing = evidence.sources.find((source) => source.path === hit.path);
    if (existing) return [existing];
    if (evidence.sources.length >= 15) return [];
    const entry = { ...hit, index: evidence.sources.length + 1 };
    evidence.sources.push(entry);
    added.push(entry);
    return [entry];
  });
  return { matches, added };
}

export function recordWeb(evidence: AgentEvidence, source: AgentWebSource, index?: number) {
  const existing = evidence.webSources.find((entry) =>
    index !== undefined
      ? entry.index === index
      : source.kind === 'stock' || source.kind === 'weather'
        ? entry.kind === source.kind && entry.title === source.title
        : (entry.kind === undefined || entry.kind === 'page') && entry.url === source.url,
  );
  if (existing && source.accessedAt === undefined) return { entry: existing };
  if (!existing && evidence.webSources.length >= 10) return {};
  const entry = { ...source, index: existing?.index ?? evidence.webSources.length + 1 };
  if (existing) evidence.webSources[existing.index - 1] = entry;
  else evidence.webSources.push(entry);
  return { entry, update: entry };
}
