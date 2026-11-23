const entities: Record<string, string> = {
  amp: '&',
  nbsp: ' ',
  quot: '"',
  apos: "'",
};

/** Preserve line offsets for notes whose imported content includes a page shell. */
export function stripNoteBoilerplate(text: string): string {
  const leaveNewlines = (markup: string) => markup.replace(/[^\r\n]+/g, ' ');
  return text
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<!--[^]*?(?:-->|$)/g, leaveNewlines)
    .replace(
      /<\s*(script|style|head|nav|footer|template|iframe|svg)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi,
      leaveNewlines,
    );
}

/** Keep note evidence readable when imported Markdown contains embedded page markup. */
export function plainNoteExcerpt(text: string): string {
  return stripNoteBoilerplate(text)
    .replace(
      /^[ \t]*`{3,}(?:html?|xhtml)\b[^\n]*\n[\s\S]*?(?:^[ \t]*`{3,}[ \t]*$|(?![\s\S]))/gim,
      '',
    )
    .replace(/<\/?[a-z][\w:-]*(?:\s[^<>]*|\/?)>/gi, ' ')
    .replace(/&(amp|nbsp|quot|apos);/g, (_match, name: string) => entities[name] ?? '')
    .trim();
}
