import type { ReaderContent } from '../readers/document.ts';
import type { Note } from '../features/annotations/model.ts';
import { COLORS, type AnnotationIndex } from '../features/annotations/index.ts';
import { surface, indexOfRoot } from '../readers/text.ts';
import { resolve } from '../features/annotations/anchor.ts';
import { btn } from './dom.ts';
interface Hit {
  range: Range;
  note: Note;
  key: string;
  root: Element;
  i: number;
}

interface HighlightOptions {
  cells: () => ReaderContent['widgets'];
  annotations: AnnotationIndex;
  visible: () => Iterable<Element>;
  indexOf: (node: Element) => number | undefined;
  locked: () => number | undefined;
  onPin: (index: number, key: string) => void;
}
export function createHighlights({
  cells,
  annotations,
  visible,
  indexOf,
  locked,
  onPin
}: HighlightOptions) {
  let ranges: Hit[] = [],
    frame = 0,
    cache = new WeakMap<Element, ReturnType<typeof indexOfRoot>>();
  const geometry = new Map<string, Range>();
  const decorated = new Set<HTMLElement>();
  const supported = !!(window.Highlight && window.CSS?.highlights);
  function flash(range: Range) {
    if (!supported || !range) return;
    const mark = new Highlight(range);
    mark.priority = 10;
    CSS.highlights.set('jl-rn-focus', mark);
    setTimeout(() => {
      if (CSS.highlights.get('jl-rn-focus') === mark) CSS.highlights.delete('jl-rn-focus');
    }, 1250);
  }
  function hitAt(e: MouseEvent) {
    return ranges.find(
      (h) =>
        h.root.contains(e.target as Node) &&
        Array.from(h.range.getClientRects()).some(
          (r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
        )
    );
  }
  function paint() {
    ranges = [];
    geometry.clear();
    const stacks: Record<string, Highlight> = {};
    const seen = new Set<HTMLElement>();
    if (supported) for (const color of Object.keys(COLORS)) stacks[color] = new Highlight();
    const active = new Set<number>();
    for (const node of visible()) {
      const i = indexOf(node);
      if (i !== undefined) active.add(i);
    }
    const pinned = locked();
    if (pinned !== undefined) active.add(pinned);
    for (const i of active) {
      const items = annotations.rows.get(i);
      if (!items) continue;
      const c = cells()[i];
      if (!c?.node.isConnected) continue;
      const root = surface(c);
      let idx = root && cache.get(root);
      if (root && !idx) {
        idx = indexOfRoot(root);
        cache.set(root, idx);
      }
      for (const { note, key } of items) {
        const start = idx ? resolve(idx.text, note) : -1;
        if (!idx || !root || start < 0) continue;
        const range = idx.range(start, start + note.quote.length);
        if (range) {
          geometry.set(key, range);
          ranges.push({ range, note, root, i, key });
          if (supported) stacks[note.color].add(range);
        }
      }
      let b = c.node.querySelector<HTMLButtonElement>(':scope > .rn-pin');
      if (!b) {
        b = btn('', '查看本格批注', () => {}, 'rn-pin');
        b.contentEditable = 'false';
        c.node.append(b);
        decorated.add(b);
        for (const event of ['mousedown', 'dblclick', 'pointerdown'])
          b.addEventListener(event, (e) => e.stopPropagation());
      }
      seen.add(b);
      const label = '✎ ' + items.length;
      if (b.textContent !== label) b.textContent = label;
      b.title = '查看本格批注 · ' + items.length + ' 条';
      b.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        onPin(i, items[0].key);
      };
    }
    for (const b of decorated)
      if (!seen.has(b)) {
        b.remove();
        decorated.delete(b);
      }
    if (supported) for (const [color, h] of Object.entries(stacks)) CSS.highlights.set('jl-rn-' + color, h);
  }
  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint();
      });
  }
  const observer = new MutationObserver((muts) => {
    let repaint = false;
    for (const m of muts) {
      const node = m.target instanceof Element ? m.target : m.target.parentElement;
      if (!node || node.closest('.rn-pin')) continue;
      const root = node.closest('.jp-MarkdownOutput,.jp-RenderedMarkdown,.cm-content');
      if (root) cache.delete(root);
      repaint = true;
    }
    if (repaint && annotations.entries.length) schedule();
  });

  return {
    paint,
    schedule,
    flash,
    hitAt,
    geometry,
    find: (key: string) => ranges.find((hit) => hit.key === key),
    disconnect() {
      observer.disconnect();
      cache = new WeakMap();
    },
    observe(node: HTMLElement) {
      observer.observe(node, { childList: true, subtree: true, characterData: true });
    }
  };
}
