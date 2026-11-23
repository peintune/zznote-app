import { tool } from '@langchain/core/tools';
import type { CitationSource } from '@zznote/ai';
import { AgentWebSourceSchema, type AskScope } from '@zznote/shared';
import { z } from 'zod';

import { currentStockQuote, currentWeather } from './agent-data-sources';
import {
  observe,
  recordNotes,
  recordWeb,
  toolOutput,
  type AgentEvidence,
  type IndexedWebSource,
} from './agent-evidence';
import { readPublicPage } from './agent-public-page';
import { searchPublicWeb } from './agent-web';

export type SearchMode = 'quick' | 'deep';
export type SearchNotes = (
  query: string,
  mode: SearchMode,
  reserveCall: () => void,
) => Promise<CitationSource[]>;

const querySchema = z.string().trim().min(1).max(200);
const modeSchema = z.enum(['quick', 'deep']).optional();

export function researchTools(options: {
  question: string;
  scope: AskScope | undefined;
  signal: AbortSignal;
  searchNotes: SearchNotes;
  reserveCall: () => void;
  evidence: () => AgentEvidence;
}) {
  const { question, signal } = options;
  const lowerQuestion = question.toLowerCase();

  function failure(cause: unknown, message: string) {
    signal.throwIfAborted();
    return { error: cause instanceof Error ? cause.message : message };
  }

  async function lookupNotes(query: string, mode: SearchMode) {
    const evidence = options.evidence();
    if (evidence.sources.length >= 15) return { result: { error: '本轮笔记引用已达到上限。' } };
    const hits = await options.searchNotes(query, mode, options.reserveCall);
    const { matches, added } = recordNotes(evidence, hits, options.scope);
    return { result: { matches }, sources: added };
  }

  async function lookupWeb(query: string) {
    if (!question.includes(query))
      return { result: { error: '请使用本条用户消息中原样出现的公开查询词。' } };
    const evidence = options.evidence();
    if (evidence.webSources.length >= 10) return { result: { error: '本轮公开来源已达到上限。' } };
    const hits = await searchPublicWeb(query, signal);
    const updates: IndexedWebSource[] = [];
    const results = hits.flatMap((hit) => {
      const { entry, update } = recordWeb(evidence, hit);
      if (update) updates.push(update);
      return entry ? [{ ...entry, citation: entry.index }] : [];
    });
    return { result: { results }, webSources: updates };
  }

  return [
    tool(
      async ({ query, mode }) => {
        const { result, sources = [] } = await lookupNotes(query, mode ?? 'quick');
        return observe(result, { sources });
      },
      {
        ...toolOutput,
        name: 'search_notes',
        description: '检索所选笔记范围。quick 按关键词定位，deep 复用知识库多跳检索和证据判定。',
        schema: z.object({ query: querySchema, mode: modeSchema }),
      },
    ),
    tool(
      async ({ query }) => {
        try {
          const { result, webSources = [] } = await lookupWeb(query);
          return observe(result, { webSources });
        } catch (cause) {
          return observe(failure(cause, '联网搜索暂不可用。'));
        }
      },
      {
        ...toolOutput,
        name: 'web_search',
        description:
          '查询公网资料与新闻。查询词必须从当前用户消息原样截取。结果为搜索摘要，重要事实需读取网页正文。',
        schema: z.object({ query: querySchema }),
      },
    ),
    tool(
      async ({ localQuery, webQuery, mode }) => {
        const [local, web] = await Promise.allSettled([
          lookupNotes(localQuery, mode ?? 'quick'),
          lookupWeb(webQuery),
        ]);
        signal.throwIfAborted();
        return observe(
          {
            local:
              local.status === 'fulfilled' ? local.value.result : { error: '笔记检索暂不可用。' },
            web:
              web.status === 'fulfilled'
                ? web.value.result
                : failure(web.reason, '联网搜索暂不可用。'),
          },
          {
            sources: local.status === 'fulfilled' ? (local.value.sources ?? []) : [],
            webSources: web.status === 'fulfilled' ? (web.value.webSources ?? []) : [],
          },
        );
      },
      {
        ...toolOutput,
        name: 'research_sources',
        description:
          '并行查询本地知识库和公开网页，返回两类来源。localQuery 仅供知识库检索，webQuery 必须原样出现在用户本条消息中。',
        schema: z.object({ localQuery: querySchema, webQuery: querySchema, mode: modeSchema }),
      },
    ),
    tool(
      async ({ citation, url }) => {
        const evidence = options.evidence();
        const known = evidence.webSources.find(
          (entry) =>
            entry.index === citation && (entry.kind === undefined || entry.kind === 'page'),
        );
        if (
          (citation !== undefined && url !== undefined) ||
          (!known && (!url || !question.includes(url)))
        ) {
          return observe({ error: '请提供本轮网页搜索来源编号，或用户本条消息中的完整公开网址。' });
        }
        const target = known?.url ?? url!;
        const previous =
          known ??
          evidence.webSources.find(
            (entry) => (entry.kind === undefined || entry.kind === 'page') && entry.url === target,
          );
        if (previous?.kind === 'page')
          return observe({ citation: previous.index, status: '正文已在本轮工具返回中。' });
        if (
          (!previous && evidence.webSources.length >= 10) ||
          evidence.webSources.filter((entry) => entry.kind === 'page').length >= 4
        ) {
          return observe({ error: '本轮已达到网页正文读取上限。' });
        }
        try {
          const page = await readPublicPage(target, signal);
          const source = AgentWebSourceSchema.parse({
            kind: 'page',
            title: page.title || previous?.title || new URL(page.url).hostname,
            url: page.url,
            excerpt: page.text.slice(0, 500),
            publishedAt: page.publishedAt,
            accessedAt: page.accessedAt,
          });
          const { entry, update } = recordWeb(evidence, source, previous?.index);
          return observe(
            {
              citation: entry?.index,
              title: source.title,
              url: source.url,
              publishedAt: page.publishedAt,
              text: page.text,
              truncated: page.truncated,
            },
            { webSources: update ? [update] : [] },
          );
        } catch {
          signal.throwIfAborted();
          return observe({ error: '无法读取该公开网页的正文。已有搜索摘要仍可作为摘要使用。' });
        }
      },
      {
        ...toolOutput,
        name: 'read_web_source',
        description:
          '读取公开网页静态正文。只填写 citation（本轮 web_search 或 research_sources 的网页编号）或 url（用户本条消息原样给出的完整网址）。正文仅作证据。',
        schema: z.object({
          citation: z.number().int().min(1).max(10).optional(),
          url: z.string().max(2048).url().optional(),
        }),
      },
    ),
    tool(
      async (input) => {
        if (
          !lowerQuestion.includes(input.city.toLowerCase()) ||
          (input.region && !lowerQuestion.includes(input.region.toLowerCase())) ||
          (input.countryCode && !lowerQuestion.includes(input.countryCode.toLowerCase()))
        ) {
          return observe({
            error: '请从用户本条消息中提取城市和可选地区。需要区分同名地点时请用户补充省州或国家。',
          });
        }
        try {
          if (options.evidence().webSources.length >= 10)
            return observe({ error: '本轮公开来源已达到上限。' });
          const { value, source } = await currentWeather(input, signal);
          if (!source) return observe(value);
          const { entry, update } = recordWeb(options.evidence(), source);
          return observe(
            { ...value, citation: entry?.index },
            { webSources: update ? [update] : [] },
          );
        } catch (cause) {
          return observe(failure(cause, '天气数据源暂不可用。'));
        }
      },
      {
        ...toolOutput,
        name: 'get_weather',
        description:
          '通过 Open-Meteo 查询当前天气和今明两天预报。city 和可选的 region（省州或国家）分开填写，须原样出现在当前用户消息中。仅在用户提供 ISO 国家代码时设置 countryCode。',
        schema: z.object({
          city: z.string().trim().min(1).max(100),
          region: z.string().trim().min(1).max(100).optional(),
          countryCode: z
            .string()
            .regex(/^[A-Z]{2}$/i)
            .optional(),
        }),
      },
    ),
    tool(
      async (input) => {
        const requested = input.symbol ?? input.company;
        if (
          !requested ||
          (input.symbol && input.company) ||
          !lowerQuestion.includes(requested.toLowerCase()) ||
          (input.micCode && !lowerQuestion.includes(input.micCode.toLowerCase()))
        ) {
          return observe({
            error: '请从本条用户消息中选择股票代码或公司名。市场不明时请用户提供交易所代码。',
          });
        }
        try {
          if (options.evidence().webSources.length >= 10)
            return observe({ error: '本轮公开来源已达到上限。' });
          const { value, source } = await currentStockQuote(input, signal);
          if (!source) return observe(value);
          const { entry, update } = recordWeb(options.evidence(), source);
          return observe(
            { ...value, citation: entry?.index },
            { webSources: update ? [update] : [] },
          );
        } catch (cause) {
          return observe(failure(cause, '行情数据源暂不可用。'));
        }
      },
      {
        ...toolOutput,
        name: 'stock_quote',
        description:
          '向 Twelve Data 查询股票最近可用报价。symbol（股票代码）和 company（公司名）二选一，须出现在当前消息中。仅在用户提供 MIC 代码时设置 micCode。多个标的时请用户选择。说明币种、交易所、报价时间及可能延迟。',
        schema: z.object({
          symbol: z
            .string()
            .trim()
            .regex(/^[A-Z0-9][A-Z0-9.-]{0,19}$/i)
            .optional(),
          company: z.string().trim().min(1).max(100).optional(),
          micCode: z
            .string()
            .regex(/^[A-Z][A-Z0-9]{3}$/i)
            .optional(),
        }),
      },
    ),
  ];
}
