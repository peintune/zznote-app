const TOOL_MARKUP = /<\s*\/?\s*[|｜]{1,2}\s*DSML(?=[|｜\s]|$)/i;
const STREAM_PREFIX = /<\/?[|｜]{1,2}(?:D(?:S(?:M(?:L)?)?)?)?$/i;

/** DSML-looking output is model protocol, never a user-visible answer or executable request. */
export function visibleModelText(value: string, streaming = false): string {
  const marker = value.search(TOOL_MARKUP);
  if (marker >= 0)
    return value
      .slice(0, marker)
      .replace(/\\?\s*$/, '')
      .trimEnd();
  return streaming ? value.replace(STREAM_PREFIX, '') : value;
}
