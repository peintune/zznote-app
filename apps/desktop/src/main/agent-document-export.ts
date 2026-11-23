import { hashContent } from '@zznote/core';
import { exportNotes, markdownToPptx } from '@zznote/exporters';
import type { AgentFormat } from '@zznote/shared';
import type { AgentDocumentTask, AgentDocuments } from './conversations/agent-documents';
import { htmlToPdf } from './export-pdf';

export function renderAgentHtml(title: string, markdown: string): string {
  const html = exportNotes({
    format: 'html',
    notes: [{ path: '报告.md', content: `# ${title}\n\n${markdown}` }],
    safeHtml: true,
  });
  return new TextDecoder().decode(html.data);
}

export function documentFilename(title: string, format: AgentFormat): string {
  const base = Array.from(title)
    .map((char) => (char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char) ? '-' : char))
    .join('')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80);
  return `${base || '报告'}.${format}`;
}

export async function renderAgentFormat(
  store: AgentDocuments,
  conversationId: string,
  id: string,
  format: AgentFormat,
  signal?: AbortSignal,
): Promise<void> {
  const { document, markdown } = store.get(conversationId, id);
  const file = document.formats.find((item) => item.format === format);
  if (!file || file.status === 'ready') return;
  signal?.throwIfAborted();
  const title = document.title;
  const data =
    format === 'docx'
      ? exportNotes({
          format,
          notes: [
            {
              path: documentFilename(title, 'docx').replace(/\.docx$/, '.md'),
              content: `# ${title}\n\n${markdown}`,
            },
          ],
        }).data
      : format === 'pdf'
        ? await htmlToPdf(renderAgentHtml(title, markdown))
        : format === 'pptx'
          ? await markdownToPptx(title, markdown)
          : new TextEncoder().encode(renderAgentHtml(title, markdown));
  signal?.throwIfAborted();
  if (data.length > 8 * 1024 * 1024) throw new Error('成品过大。');
  store.save(id, format, data);
}

export async function renderAgentDocument(
  task: AgentDocumentTask,
  draft: { title: string; markdown: string; formats: AgentFormat[] },
  signal: AbortSignal,
) {
  const formats = [...new Set(draft.formats)];
  const occurrence = `${task.taskId}:${hashContent(JSON.stringify([draft.title, draft.markdown, formats]))}`;
  const id = task.store.prepare(
    task.conversationId,
    occurrence,
    draft.title,
    draft.markdown,
    formats,
  );
  for (const format of formats) {
    try {
      await renderAgentFormat(task.store, task.conversationId, id, format, signal);
    } catch {
      signal.throwIfAborted();
    }
  }
  return task.store.get(task.conversationId, id).document;
}
