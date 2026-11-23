import { ToolMessage } from '@langchain/core/messages';
import { expect, it, vi } from 'vitest';
import { openConversationStore } from '../src/main/conversations/store';
import { renderAgentDocument, renderAgentFormat } from '../src/main/agent-document-export';
import { recoverDocumentDelivery } from '../src/main/agent-document-tools';
import { evidenceFrom } from '../src/main/agent-evidence';
import { htmlToPdf } from '../src/main/export-pdf';

vi.mock('../src/main/export-pdf', () => ({ htmlToPdf: vi.fn() }));

it('retains successful formats, retries only the failed one, and deletes bytes with the conversation', async () => {
  const store = openConversationStore(':memory:');
  try {
    const conversationId = store.create('vault');
    const task = { conversationId, taskId: 'one', store: store.documents };
    const draft = {
      title: '归档报告',
      markdown: '## 正文\n\n<script>alert(1)</script>',
      formats: ['pdf', 'docx', 'html'] as const,
    };
    vi.mocked(htmlToPdf).mockRejectedValueOnce(new Error('simulated printer failure'));
    const document = await renderAgentDocument(
      task,
      { ...draft, formats: [...draft.formats] },
      new AbortController().signal,
    );
    expect(document.formats.map(({ status }) => status)).toEqual(['failed', 'ready', 'ready']);
    expect(store.documents.read(conversationId, document.id, 'pdf')).toBeNull();
    const html = store.documents.read(conversationId, document.id, 'html');
    expect(new TextDecoder().decode(html!)).not.toContain('<script>');

    vi.mocked(htmlToPdf).mockResolvedValueOnce(new TextEncoder().encode('%PDF-example'));
    await renderAgentFormat(store.documents, conversationId, document.id, 'pdf');
    await renderAgentFormat(store.documents, conversationId, document.id, 'pdf');
    expect(htmlToPdf).toHaveBeenCalledTimes(2);
    expect(
      store.documents.get(conversationId, document.id).document.formats.map(({ status }) => status),
    ).toEqual(['ready', 'ready', 'ready']);
    expect(store.documents.read(conversationId, document.id, 'html')).toEqual(html);
    expect(store.documents.read(store.create('other-vault'), document.id, 'html')).toBeNull();
    store.delete('vault', conversationId);
    expect(store.documents.read(conversationId, document.id, 'html')).toBeNull();
  } finally {
    store.close();
  }
});

it('recovers only saved nonempty formats from the paused task and requires every requested format', async () => {
  const store = openConversationStore(':memory:');
  try {
    const conversationId = store.create('vault');
    const task = { conversationId, taskId: 'paused', store: store.documents };
    const signal = new AbortController().signal;
    const draft = { title: '报告', markdown: '## 数据', formats: ['html'] as ['html'] };
    await renderAgentDocument({ ...task, taskId: 'earlier' }, draft, signal);
    const evidence = evidenceFrom([]);
    expect(recoverDocumentDelivery(task, evidence)).toBeUndefined();

    const html = await renderAgentDocument(task, draft, signal);
    evidence.requestedFormats = ['html', 'pdf'];
    expect(recoverDocumentDelivery(task, evidence)).toBeUndefined();
    expect(evidence.actions).toEqual([]);
    evidence.requestedFormats = ['html'];
    expect(recoverDocumentDelivery(task, evidence)).toContain('文件');
    expect(evidence.actions).toEqual([html]);
  } finally {
    store.close();
  }
});

it('restores a revised delivery plan and lets the agent finish in chat', () => {
  const receipt = (formats: string[], replace: boolean) =>
    new ToolMessage({
      content: '{}',
      tool_call_id: 'fixture',
      artifact: { requestedFormats: formats, formatPlanReplaced: replace },
    });
  const initial = receipt(['pdf', 'html'], false);
  const revised = receipt(['html'], true);
  expect(evidenceFrom([initial, revised]).requestedFormats).toEqual(['html']);
  expect(evidenceFrom([initial, revised, receipt([], true)])).toMatchObject({
    requestedFormats: [],
    formatPlanReplaced: true,
  });
});
