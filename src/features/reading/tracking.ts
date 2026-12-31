import type { Position } from '../annotations/model.ts';
// Headings are derived from cell source so off-screen, virtualized cells also participate.
export function headings(markdown: string) {
  let fence = null,
    previous = '';
  const result = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (fence) {
      if (fence.test(line)) fence = null;
      continue;
    }
    const code = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (code) {
      fence = new RegExp('^ {0,3}' + code[1][0] + '{' + code[1].length + ',}\\s*$');
      previous = '';
      continue;
    }
    const title = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/);
    const underline = previous && line.match(/^ {0,3}(=+|-+)\s*$/);
    if (title || underline) {
      const depth = title ? title[1].length : (underline as RegExpMatchArray)[1][0] === '=' ? 1 : 2;
      const text = (title ? title[2] : previous)
        .replace(/\s+#+\s*$/, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[*`]/g, '')
        .trim();
      if (text) result.push({ depth, text });
      previous = '';
    } else previous = /^ {4}|^\t/.test(line) ? '' : line.trim();
  }
  return result;
}
export function chapters(models: readonly { type: string; sharedModel?: { getSource(): string } }[]) {
  let current = { index: -1, title: '开篇', path: '开篇' };
  const stack: string[] = [];
  return models.map((cell, i) => {
    if (cell.type === 'markdown') {
      for (const { depth, text } of headings(cell.sharedModel?.getSource() ?? '')) {
        stack.length = depth - 1;
        stack.push(text);
        current = { index: i, title: text, path: stack.filter(Boolean).join(' › ') };
      }
    }
    return current;
  });
}
export const progressKey = 'reading_position_v1';
export const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function locate(models: readonly { id: string }[], value: unknown) {
  const saved = value as Position | null;
  if (
    !models.length ||
    !saved ||
    typeof saved.cellId !== 'string' ||
    !Number.isSafeInteger(saved.index) ||
    saved.index < 0
  )
    return null;
  const match = models.findIndex((m) => m.id === saved.cellId);
  const index = match < 0 ? Math.min(models.length - 1, saved.index) : match;
  return {
    index,
    fraction: Number.isFinite(saved.fraction) ? clamp(saved.fraction) : 0,
    approx: match < 0
  };
}
export const distance = (rect: DOMRect, y: number) => Math.max(0, rect.top - y, y - rect.bottom);
export function readingPoint(view: DOMRect, scroller: HTMLElement) {
  const atTop = scroller.scrollTop <= 2;
  const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
  return view.top + view.height * (atTop ? 0 : atEnd ? 1 : 0.32);
}
