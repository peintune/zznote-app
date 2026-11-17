/**
 * 代码块语法高亮（UI-04）。
 *
 * 用 lowlight（highlight.js 的 AST 封装）+ Tiptap 的 CodeBlockLowlight。
 * 选它而不是 Shiki：Shiki 要跑正则编译、包体大一倍，且默认按主题配色
 * （需要自己生成 CSS 变量）；这里只需要「代码块里的关键字有点颜色」，
 * lowlight 的 `common` 语法集（37 种语言）已经够用，约 200KB。
 *
 * 语言集只用 `common`：全量 `all` 会让打出来的主包多 1MB 以上，
 * 而笔记里的代码块 99% 是 js/ts/python/bash/sql/json。
 */

import { common, createLowlight } from 'lowlight';

/** 编辑器与源码视图共用的实例（createLowlight 只该建一次）。 */
export const lowlight = createLowlight(common);

/**
 * 短名与社区习惯写法 → highlight.js 的规范语言 id。
 *
 * 注意：`lowlight.registered('js')` 返回 **true**（它注册了别名），但
 * `highlight('js', ...)` 产出的 class 是 `language-js`，而且在不同语言之间
 * 有歧义。统一映射到规范 id 更可控，也让「语言标注」显示完整名字。
 */
const ALIASES: Record<string, string> = {
  // 短名
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  rb: 'ruby',
  sh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  rs: 'rust',
  kt: 'kotlin',
  kts: 'kotlin',
  cs: 'csharp',
  // 变体与社区写法
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  tsx: 'typescript',
  htm: 'xml',
  html: 'xml',
  vue: 'xml',
  svelte: 'xml',
  jsonc: 'json',
  toml: 'ini',
  cfg: 'ini',
  conf: 'ini',
  shell: 'bash',
  console: 'bash',
  zsh: 'bash',
  dockerfile: 'bash',
  node: 'javascript',
  text: 'plaintext',
  txt: 'plaintext',
};

/** 把围栏里写的语言名规整成 lowlight 认识的 id；不认识返回 undefined。 */
export function resolveLanguage(raw: string | undefined): string | undefined {
  const name = (raw ?? '').trim().toLowerCase();
  if (!name) return undefined;
  const mapped = ALIASES[name] ?? name;
  return lowlight.registered(mapped) ? mapped : undefined;
}

/**
 * 从 shebang 猜语言（UI-05）。
 *
 * 无扩展名的脚本很常见（`bin/deploy`、`hooks/pre-commit`），按扩展名一律得到
 * 「纯文本」。但这类文件第一行几乎总有 `#!/usr/bin/env python3`，
 * 是比扩展名更可靠的信号。
 *
 * 只认 shebang 里的解释器名，不做更聪明的推断：`#!/bin/sh` 就是 bash，
 * 而不是去解析脚本内容猜它其实是个 Perl。
 */
export function languageFromShebang(content: string): string | undefined {
  // shebang 必须在第一行；允许 CRLF 与 BOM 后的写法。
  const first = content.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  if (!first.startsWith('#!')) return undefined;

  // `#!/usr/bin/env -S python3 -u` 这类要取 env 后面的第一个非选项词。
  const parts = first
    .slice(2)
    .trim()
    .split(/\s+/)
    .filter((part) => part && !part.startsWith('-'));

  const isEnv = parts[0]?.endsWith('/env') || parts[0] === 'env';
  const raw = isEnv ? parts[1] : parts[0]?.split('/').pop();
  if (!raw) return undefined;

  // `python3.11` / `node` / `ruby` 都要能对上语言 id。
  const base = raw.replace(/[\d.]+$/, '');
  return resolveLanguage(base);
}

/**
 * 综合判断一个文件该用什么语言高亮。
 *
 * 顺序：扩展名优先（`.py` 一定比 shebang 可靠），没有扩展名才看 shebang。
 * 反过来会让「叫 `python` 的 Markdown 文件」被当成 Python。
 */
export function detectLanguage(relPath: string, content: string): string | undefined {
  const base = relPath.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1) : '';

  if (ext) return resolveLanguage(ext);
  return languageFromShebang(content);
}
