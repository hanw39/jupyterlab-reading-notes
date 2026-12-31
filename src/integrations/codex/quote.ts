// Store the quote in the unsent chat draft, never in notebook metadata.
export function withQuote(
  draft: string,
  filename: string,
  number: number,
  text: string,
  code = false,
  unit = '格'
) {
  const name = filename.replace(/[\r\n]+/g, ' ');
  const source = '> ' + name + (number ? ' · 第 ' + number + ' ' + unit : '');
  let body = text.replace(/\r\n?/g, '\n');
  if (code) {
    const fence = '`'.repeat(Math.max(3, ...Array.from(body.matchAll(/`+/g), (m) => m[0].length + 1)));
    body = fence + '\n' + body + '\n' + fence;
  }
  const block =
    source +
    '\n' +
    body
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n') +
    '\n\n';
  if (draft.startsWith(block)) return draft;
  return block + draft;
}
