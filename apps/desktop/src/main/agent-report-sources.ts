import { parseCitations } from '@zznote/ai';
import type { AgentEvidence } from './agent-evidence';

function text(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>|]/g, '\\$&');
}

export function appendReportSources(markdown: string, evidence: AgentEvidence): string {
  const sections = [markdown];
  const referenced = new Set(
    parseCitations(markdown, evidence.sources).flatMap((cite) =>
      cite.source ? [cite.source.index] : [],
    ),
  );
  const notes = referenced.size
    ? evidence.sources.filter((source) => referenced.has(source.index))
    : evidence.sources.filter((source) => !/\.html?$/i.test(source.path));
  if (notes.length) {
    sections.push(
      [
        '## 本地知识库来源',
        '',
        ...notes.map(
          (source) =>
            `- \\[${source.index}\\] ${text(source.title)} · ${text(source.path)}${source.line > 0 ? ` · 第 ${source.line} 行` : ''}`,
        ),
      ].join('\n'),
    );
  }
  if (evidence.webSources.length) {
    sections.push(
      [
        '## 公开网页与数据来源',
        '',
        ...evidence.webSources.map((source) => {
          const url = new URL(source.url).href;
          const kind = {
            page: '网页正文',
            weather: '天气模型预报',
            stock: '最近可用报价，可能延迟',
          } as const;
          const parts = [
            `网页 ${source.index} · ${text(source.title)} · ${source.kind ? kind[source.kind] : '搜索摘要'}`,
            source.asOf ? `数据时间 ${text(source.asOf)}` : '',
            source.publishedAt ? `发布于 ${text(source.publishedAt)}` : '',
            source.accessedAt ? `读取于 ${text(source.accessedAt)}` : '',
            `[${text(url)}](<${url}>)`,
          ];
          return `- ${parts.filter(Boolean).join(' · ')}`;
        }),
      ].join('\n'),
    );
  }
  return sections.join('\n\n');
}
