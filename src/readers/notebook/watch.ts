import { KEY, type AnnotationIndex } from '../../features/annotations/index.ts';
import { chapters } from '../../features/reading/tracking.ts';
import type { Cell, ReaderDocument } from '../document.ts';

interface WatchOptions {
  active: () => ReaderDocument | null;
  annotations: AnnotationIndex;
  render: () => void;
  onViewport: () => void;
  onChange: () => void;
}

export function observeCells({ active, annotations, render, onViewport, onChange }: WatchOptions) {
  const cells = () => {
    const doc = active();
    return doc && !doc.isDisposed ? doc.content.widgets : [];
  };
  const isPDF = () => active()?.content.isPDF;
  let debounce = 0,
    sections: ReturnType<typeof chapters> = [];
  function collect() {
    sections = isPDF()
      ? cells().map((_, i) => ({ index: i, title: '第 ' + (i + 1) + ' 页', path: '第 ' + (i + 1) + ' 页' }))
      : chapters(cells().map((c) => c.model));
    annotations.collect(cells());
  }
  // Cell metadata and structural edits are separate. Recording progress never scans the notebook.
  const dirtyRows = new Set<Cell>();
  let dirtySections = false;
  function changed(cell: Cell, change?: { key?: string } | void) {
    if (change?.key && change.key !== KEY) return;
    if (change?.key === KEY) dirtyRows.add(cell);
    else if (cell.type === 'markdown') dirtySections = true;
    else return;
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      const prev = sections;
      if (dirtySections) sections = chapters(cells().map((c) => c.model));
      dirtySections = false;
      const before = annotations.entries;
      if (dirtyRows.size) {
        for (const model of dirtyRows) {
          const i = cells().findIndex((w) => w.model === model);
          if (i >= 0) annotations.refresh(i, model);
        }
        dirtyRows.clear();
        annotations.rebuild();
      }
      if (
        (prev !== sections &&
          sections.some((s, i) => s.path !== prev[i]?.path || s.index !== prev[i]?.index)) ||
        (before !== annotations.entries &&
          (annotations.entries.length !== before.length ||
            annotations.entries.some(
              (e, i) =>
                e.note !== before[i].note && JSON.stringify(e.note) !== JSON.stringify(before[i].note)
            )))
      )
        render();
      onChange();
    }, 180);
  }
  const watched = new Set<Cell>(),
    nearby = new Set<Element>();
  let rowIndex = new WeakMap<Element, number>(),
    visibility: IntersectionObserver | null = null;
  function unwatch() {
    for (const cell of watched) {
      cell.metadataChanged?.disconnect(changed);
      cell.contentChanged?.disconnect(changed);
    }
    visibility?.disconnect();
    visibility = null;
    nearby.clear();
    rowIndex = new WeakMap();
    watched.clear();
    dirtyRows.clear();
    dirtySections = false;
    clearTimeout(debounce);
  }
  function rebuild() {
    unwatch();
    const nb = active();
    if (nb && !isPDF()) {
      visibility = new IntersectionObserver(
        (changes, source) => {
          if (source !== visibility) return;
          for (const c of changes) {
            if (c.isIntersecting) nearby.add(c.target);
            else nearby.delete(c.target);
          }
          onViewport();
        },
        { root: nb.content.outerNode || nb.content.node, rootMargin: '280px 0px' }
      );
    }
    cells().forEach(({ node, model }, i) => {
      rowIndex.set(node, i);
      if (!visibility) return;
      visibility.observe(node);
      watched.add(model);
      model.metadataChanged?.connect(changed);
      if (model.type === 'markdown') model.contentChanged?.connect(changed);
    });
    collect();
    render();
    onChange();
  }
  return {
    nearby,
    unwatch,
    rebuild,
    get sections() {
      return sections;
    },
    indexOf: (node: Element) => rowIndex.get(node)
  };
}
