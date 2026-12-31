import type { Anchor } from './model.ts';
// A range is stored in the rendered text and independent from the Markdown source.
export function anchor(text: string, start: number, end: number): Anchor {
  return {
    start,
    quote: text.slice(start, end),
    left: text.slice(Math.max(0, start - 32), start),
    right: text.slice(end, end + 32)
  };
}
export function resolve(text: string, n: Anchor) {
  if (!n.quote) return -1;
  let at = text.indexOf(n.quote),
    best = -1,
    score = -1,
    tied = false;
  while (at !== -1) {
    let a = 0,
      b = 0;
    while (a < n.left.length && text[at - 1 - a] === n.left.at(-1 - a)) a++;
    while (b < n.right.length && text[at + n.quote.length + b] === n.right[b]) b++;
    const points = (a + b) * 2 + Number(at === n.start);
    if (points > score) {
      best = at;
      score = points;
      tied = false;
    } else if (points === score) tied = true;
    at = text.indexOf(n.quote, at + 1);
  }
  return tied ? -1 : best;
}
