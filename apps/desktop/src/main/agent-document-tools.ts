import { tool } from '@langchain/core/tools';
import { extractPptx } from '@zznote/preview';
import {
  AgentFormatSchema,
  visibleModelText,
  ZzError,
  type AgentDocument,
  type AgentFormat,
} from '@zznote/shared';
import { z } from 'zod';
import { renderAgentDocument } from './agent-document-export';
import { observe, toolOutput, type AgentEvidence } from './agent-evidence';
import { appendReportSources } from './agent-report-sources';
import { WorkspaceText, type AgentWorkspace } from './agent-workspace';
import type { AgentDocumentTask } from './conversations/agent-documents';

export function missingDocumentFormats(
  task: AgentDocumentTask,
  evidence: AgentEvidence,
): AgentFormat[] {
  return [...new Set(evidence.requestedFormats)].filter(
    (format) =>
      !evidence.actions.some(
        (action) =>
          action.kind === 'document' &&
          action.formats.some((file) => file.format === format && file.status === 'ready') &&
          (task.store.read(task.conversationId, action.id, format)?.length ?? 0) > 0,
      ),
  );
}

export function recoverDocumentDelivery(
  task: AgentDocumentTask,
  evidence: AgentEvidence,
): string | undefined {
  const required = new Set(evidence.requestedFormats);
  const documents = task.store.listForTask(task.conversationId, task.taskId);
  if (!required.size && !evidence.formatPlanReplaced) {
    // Older checkpoints recorded render results without a separate delivery plan.
    for (const document of documents) {
      for (const file of document.formats) required.add(file.format);
    }
  }
  if (!required.size) return;
  const ready = new Set<AgentDocument>();
  for (const format of required) {
    const document = documents.find((item) =>
      item.formats.some(
        (file) => file.format === format && file.status === 'ready' && file.bytes > 0,
      ),
    );
    if (!document) return;
    ready.add(document);
  }
  const otherActions = evidence.actions.filter((action) => action.kind !== 'document');
  const requiredCards = [...ready, ...otherActions];
  if (requiredCards.length > 4) return;
  const readyIds = new Set([...ready].map((document) => document.id));
  const otherDocuments = evidence.actions.filter(
    (action) => action.kind === 'document' && !readyIds.has(action.id),
  );
  evidence.actions = [...requiredCards, ...otherDocuments.slice(0, 4 - requiredCards.length)];
  return '已生成请求的文件，可在成品卡片中预览或保存。';
}

export function documentTools(
  task: AgentDocumentTask,
  workspace: AgentWorkspace,
  currentEvidence: () => AgentEvidence,
  signal: AbortSignal,
) {
  return [
    tool(
      async ({ title, markdown, draftPath, formats }) => {
        const evidence = currentEvidence();
        evidence.requestedFormats = [...new Set([...evidence.requestedFormats, ...formats])];
        const receipt = (content: unknown, actions: AgentDocument[] = []) =>
          observe(content, { requestedFormats: formats, actions });
        if ((markdown === undefined) === (draftPath === undefined))
          return receipt({ error: '请选择 Markdown 正文或工作区草稿路径。' });
        if (evidence.actions.length >= 4)
          return receipt({ error: '本次任务的成品和操作卡片已达到上限。' });
        try {
          const draft = draftPath ? await workspace.read(draftPath) : (markdown ?? '');
          const body = visibleModelText(draft).trim();
          if (!body || body.length > 8000) return receipt({ error: '正文须为 1 到 8000 字符。' });
          const document = await renderAgentDocument(
            task,
            { title, formats, markdown: appendReportSources(body, evidence) },
            signal,
          );
          const existing = evidence.actions.findIndex(
            (item) => item.kind === 'document' && item.id === document.id,
          );
          if (existing >= 0) evidence.actions[existing] = document;
          else evidence.actions.push(document);
          return receipt(document, [document]);
        } catch (error) {
          signal.throwIfAborted();
          return receipt({
            error: error instanceof ZzError ? error.message : '无法读取草稿或生成报告成品。',
          });
        }
      },
      {
        ...toolOutput,
        name: 'render_document',
        description:
          '用 Markdown 正文或现有的工作区 Markdown 草稿渲染 PDF、Word(docx)、HTML 或 PowerPoint(pptx)。幻灯片用二级标题划分主题。成功后会话内立即有可预览和保存的成品。',
        schema: z.object({
          title: z.string().trim().min(1).max(120),
          markdown: z.string().trim().min(1).max(8000).optional(),
          draftPath: WorkspaceText.regex(/\.md$/i).optional(),
          formats: z.array(AgentFormatSchema).min(1).max(AgentFormatSchema.options.length),
        }),
      },
    ),
    tool(
      ({ id, format }) => {
        if (!currentEvidence().actions.some((item) => item.kind === 'document' && item.id === id))
          return observe({ error: '找不到本次任务生成的成品。' });
        const bytes = task.store.read(task.conversationId, id, format);
        if (!bytes?.length) return observe({ error: '这个格式还未生成。' });
        if (format !== 'pptx') return observe({ format, bytes: bytes.length });
        const { slides } = extractPptx(bytes);
        return observe({
          format,
          bytes: bytes.length,
          pageCount: slides?.length ?? 0,
          slideTitles: slides?.slice(0, 30).map((slide) => slide[0]?.slice(0, 120) ?? ''),
        });
      },
      {
        ...toolOutput,
        name: 'inspect_document',
        description: '按成品 id 和格式核对实际生成的文件，PPTX 还返回页数和页面标题。',
        schema: z.object({ id: z.uuid(), format: AgentFormatSchema }),
      },
    ),
  ];
}
