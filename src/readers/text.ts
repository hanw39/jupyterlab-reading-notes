export function surface(cell: { node: HTMLElement; model: { type: string } } | undefined) {
  return (
    cell?.node.querySelector(
      '.rn-pdftext, .jp-MarkdownOutput:not(.lm-mod-hidden), .jp-RenderedMarkdown:not(.lm-mod-hidden)'
    ) || (cell?.model.type === 'code' ? cell.node.querySelector('.cm-content') : null)
  );
}
export function indexOfRoot(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '',
    parts: [Text, number][] = [],
    node: Text | null,
    line: Element | null = null;
  while ((node = walker.nextNode() as Text | null)) {
    if (
      !node.length ||
      node.parentElement?.closest(
        'script,style,.jp-HeadingCollapse,.jp-InternalAnchorLink,.cm-widgetBuffer'
      )
    )
      continue;
    const row = node.parentElement?.closest('.cm-line');
    if (row && line && line !== row) text += '\n';
    line = row ?? null;
    parts.push([node, text.length]);
    text += node.data;
  }
  return {
    text,
    offset: (node: Node, k: number) => {
      const item = parts.find((p) => p[0] === node);
      if (item) return item[1] + k;
      if (node.nodeType !== 1) return -1;
      const r = document.createRange();
      r.setStart(root, 0);
      r.setEnd(node, k);
      const prior = parts.filter(([p]) => r.comparePoint(p, p.length) <= 0).pop();
      return prior ? prior[1] + prior[0].length : 0;
    },
    range: (start: number, end: number) => {
      let r = new Range();
      for (const [p, i] of parts) {
        if (i <= start && i + p.length > start) r.setStart(p, start - i);
        if (i < end && i + p.length >= end) {
          r.setEnd(p, end - i);
          return r.collapsed ? null : r;
        }
      }
      return null;
    }
  };
}
