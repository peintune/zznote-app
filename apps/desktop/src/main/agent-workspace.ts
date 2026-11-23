import { constants } from 'node:fs';
import { mkdir, open, readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { hashContent, isErrno, resolveInVault, writeFileAtomic } from '@zznote/core';
import { AgentPathSchema, ZzError } from '@zznote/shared';
import { z } from 'zod';

export const MAX_DRAFT_BYTES = 64 * 1024;
export const WorkspaceFile = AgentPathSchema.min(1);
export const WorkspaceText = WorkspaceFile.regex(
  /\.(?:md|txt|html?|csv|tsv|json|ya?ml|xml|css|svg|log)$/i,
);

function conversationDirectory(id: string): string {
  return `agent-workspaces/${z.uuid().parse(id)}`;
}

export async function removeConversationWorkspace(userData: string, conversationId: string) {
  const { absolute, exists } = await resolveInVault(
    await realpath(userData),
    conversationDirectory(conversationId),
  );
  if (exists && (await realpath(absolute)) === absolute)
    await rm(absolute, { recursive: true, force: true });
}

/** Drafts have a separate root for each task, retained for checkpoint resume. */
export class AgentWorkspace {
  constructor(
    private readonly userData: string,
    private readonly conversationId: string,
    private readonly id: string,
  ) {}

  async root(): Promise<string> {
    const parent = await realpath(this.userData);
    const relative = `${conversationDirectory(this.conversationId)}/${z.uuid().parse(this.id)}`;
    const { absolute } = await resolveInVault(parent, relative);
    await mkdir(absolute, { recursive: true, mode: 0o700 });
    const verified = await resolveInVault(parent, relative);
    if ((await realpath(verified.absolute)) !== absolute)
      throw new ZzError('ZZ_INVALID_INPUT', '任务目录不可使用符号链接。');
    return absolute;
  }

  async list(directory: string, offset: number) {
    const { absolute } = await resolveInVault(await this.root(), AgentPathSchema.parse(directory));
    const entries = (await readdir(absolute, { withFileTypes: true }))
      .filter((entry) => entry.isFile() || entry.isDirectory())
      .filter((entry) => AgentPathSchema.safeParse(entry.name).success)
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return {
      entries: entries.slice(offset, offset + 25).map((entry) => ({
        path: path.posix.join(directory, entry.name),
        kind: entry.isDirectory() ? 'directory' : 'file',
      })),
      nextOffset: offset + 25 < entries.length ? offset + 25 : null,
    };
  }

  async mkdir(directory: string) {
    const { absolute } = await resolveInVault(await this.root(), WorkspaceFile.parse(directory));
    await mkdir(absolute, { recursive: true, mode: 0o700 });
    return { path: directory, status: 'ready' };
  }

  async read(file: string, limit = MAX_DRAFT_BYTES): Promise<string> {
    const data = await this.readBytes(WorkspaceText.parse(file), limit);
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  }

  private async readBytes(file: string, limit: number): Promise<Uint8Array> {
    const { absolute } = await resolveInVault(await this.root(), file);
    const handle = await open(
      absolute,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit)
        throw new ZzError('ZZ_INVALID_INPUT', '仅支持工作区内的普通文件，请缩小文件。');
      const data = Buffer.allocUnsafe(stat.size + 1);
      let size = 0;
      while (size < data.length) {
        const { bytesRead } = await handle.read(data, size, data.length - size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size !== stat.size) throw new ZzError('ZZ_INVALID_INPUT', '文件已变更，请重试。');
      return data.subarray(0, size);
    } finally {
      await handle.close();
    }
  }

  async create(file: string, content: string) {
    WorkspaceText.parse(file);
    this.checkSize(content);
    const { absolute } = await resolveInVault(await this.root(), file);
    await writeFileAtomic(absolute, content, { exclusive: true });
    return { path: file, bytes: Buffer.byteLength(content), version: hashContent(content) };
  }

  async edit(file: string, version: string, before: string, after: string) {
    const current = await this.read(file);
    if (hashContent(current) !== version)
      throw new ZzError('ZZ_INVALID_INPUT', '文件版本已变更，请重新读取。');
    const start = current.indexOf(before);
    if (!before || start < 0 || current.indexOf(before, start + 1) >= 0)
      throw new ZzError('ZZ_INVALID_INPUT', '要替换的原文必须在文件中恰好出现一次。');
    const content = current.slice(0, start) + after + current.slice(start + before.length);
    this.checkSize(content);
    const { absolute } = await resolveInVault(await this.root(), file);
    await writeFileAtomic(absolute, content);
    return { path: file, bytes: Buffer.byteLength(content), version: hashContent(content) };
  }

  async publish(id: string, filename: string, data: Uint8Array) {
    const directory = `artifacts/${z.uuid().parse(id)}`;
    const target = WorkspaceFile.parse(`${directory}/${filename}`);
    await this.mkdir(directory);
    const { absolute } = await resolveInVault(await this.root(), target);
    try {
      await writeFileAtomic(absolute, data, { exclusive: true });
    } catch (error) {
      if (!isErrno(error, 'EEXIST')) throw error;
    }
    const saved = await this.readBytes(target, data.length);
    if (!Buffer.from(saved).equals(data))
      throw new ZzError('ZZ_INVALID_INPUT', '目标已存在且内容不同，无法发布。');
    return { path: target, bytes: saved.length, status: 'published' };
  }

  private checkSize(content: string): void {
    if (Buffer.byteLength(content) > MAX_DRAFT_BYTES)
      throw new ZzError('ZZ_INVALID_INPUT', '草稿超过文件大小上限。');
  }
}
