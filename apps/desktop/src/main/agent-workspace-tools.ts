import { tool } from '@langchain/core/tools';
import { AgentFormatSchema, AgentPathSchema, ZzError } from '@zznote/shared';
import { hashContent, isErrno } from '@zznote/core';
import { z } from 'zod';
import { AgentCommand, hasAgentCommandSandbox, runAgentCommand } from './agent-command';
import { documentFilename } from './agent-document-export';
import { observe, toolOutput, type AgentEvidence } from './agent-evidence';
import { WorkspaceFile, WorkspaceText, type AgentWorkspace } from './agent-workspace';
import type { AgentDocumentTask } from './conversations/agent-documents';

export async function workspaceTools(
  workspace: AgentWorkspace,
  task: AgentDocumentTask,
  evidence: () => AgentEvidence,
  signal: AbortSignal,
) {
  async function run(action: () => Promise<unknown>) {
    try {
      signal.throwIfAborted();
      return observe(await action());
    } catch (error) {
      signal.throwIfAborted();
      return observe({
        error: isErrno(error, 'EEXIST')
          ? '文件已存在。读取当前版本后用 workspace_edit_file 修改，或者选用新路径。'
          : error instanceof ZzError && error.code === 'ZZ_INVALID_INPUT'
            ? error.message
            : '工作区操作失败。请检查路径、目录、参数或文件大小。',
      });
    }
  }

  const tools = [
    tool(({ directory, offset }) => run(() => workspace.list(directory, offset ?? 0)), {
      ...toolOutput,
      name: 'workspace_list_files',
      description: '列出本次任务工作区的目录，不读取笔记库。空字符串表示任务目录。',
      schema: z.object({
        directory: AgentPathSchema,
        offset: z.number().int().min(0).max(10_000).optional(),
      }),
    }),
    tool(({ directory }) => run(() => workspace.mkdir(directory)), {
      ...toolOutput,
      name: 'workspace_make_directory',
      description: '在本次任务工作区新建目录，允许创建上级目录。',
      schema: z.object({ directory: WorkspaceFile }),
    }),
    tool(
      ({ path, offset }) =>
        run(async () => {
          const content = await workspace.read(path);
          const start = offset ?? 0;
          const end = start + 8000;
          return {
            path,
            content: content.slice(start, end),
            version: hashContent(content),
            nextOffset: end < content.length ? end : null,
          };
        }),
      {
        ...toolOutput,
        name: 'workspace_read_file',
        description: '读取任务草稿并获取版本。较长文件按 nextOffset 继续读。',
        schema: z.object({
          path: WorkspaceText,
          offset: z.number().int().min(0).max(65_536).optional(),
        }),
      },
    ),
    tool(({ path, content }) => run(() => workspace.create(path, content)), {
      ...toolOutput,
      name: 'workspace_write_file',
      description:
        '新建任务工作区的文本草稿。使用相对路径和既有目录。若路径已有文件，改用编辑工具。',
      schema: z.object({ path: WorkspaceText, content: z.string().max(32_000) }),
    }),
    tool(
      ({ path, version, before, after }) => run(() => workspace.edit(path, version, before, after)),
      {
        ...toolOutput,
        name: 'workspace_edit_file',
        description: '按 workspace_read_file 返回的版本，在草稿中替换恰好出现一次的精确文字。',
        schema: z.object({
          path: WorkspaceText,
          version: z.string().max(128),
          before: z.string().min(1).max(12_000),
          after: z.string().max(24_000),
        }),
      },
    ),
    tool(
      ({ formats }) => {
        const requestedFormats = [...new Set(formats)];
        const state = evidence();
        state.requestedFormats = requestedFormats;
        state.formatPlanReplaced = true;
        return observe(
          { required_formats: requestedFormats },
          { requestedFormats, formatPlanReplaced: true },
        );
      },
      {
        ...toolOutput,
        name: 'declare_artifact',
        description:
          '可选。登记或修订本任务当前的全部交付格式，也可直接导出。若用户的目的适合在会话中完成，可传空列表取消原计划。',
        schema: z.object({ formats: z.array(AgentFormatSchema).max(4) }),
      },
    ),
    tool(
      ({ id, format }) =>
        run(async () => {
          const action = evidence().actions.find(
            (item) => item.kind === 'document' && item.id === id,
          );
          if (action?.kind !== 'document')
            throw new ZzError('ZZ_INVALID_INPUT', '请提供本次任务的成品标识。');
          const data = task.store.read(task.conversationId, id, format);
          if (!data?.length) throw new ZzError('ZZ_INVALID_INPUT', '这一格式尚未生成。');
          return workspace.publish(id, documentFilename(action.title, format), data);
        }),
      {
        ...toolOutput,
        name: 'publish_artifact',
        description:
          '将本次 render_document 的成品落盘到任务工作区，返回任务内相对路径。成品卡片始终可预览或另存。',
        schema: z.object({ id: z.uuid(), format: AgentFormatSchema }),
      },
    ),
  ];
  if (!(await hasAgentCommandSandbox())) return tools;
  return [
    ...tools,
    tool(
      ({ program, args, outputPath }) =>
        run(async () => {
          const output = await runAgentCommand(await workspace.root(), program, args, signal);
          return outputPath
            ? workspace.create(outputPath, output)
            : { stdout: output.slice(0, 8000), truncated: output.length > 8000 };
        }),
      {
        ...toolOutput,
        name: 'run_command',
        description:
          '在隔离的任务工作区运行 cat、cut、head、sort、tail、tr、uniq 或 wc。直接传参数列表。网络关闭。可将输出存为新草稿。',
        schema: z.object({
          program: AgentCommand,
          args: z.array(z.string().max(1024)).max(24),
          outputPath: WorkspaceText.optional(),
        }),
      },
    ),
  ];
}
