import type { AnnotationIndex, IndexedNote } from '../features/annotations/index.ts';
import { el, btn } from './dom.ts';
export interface Section {
  index: number;
  title: string;
  path: string;
}
interface Options {
  card: (entry: IndexedNote) => HTMLElement;
  annotations: AnnotationIndex;
  list: HTMLElement;
  search: HTMLInputElement;
  count: HTMLElement;
  filters: HTMLElement;
  visible: () => boolean;
  section: (i: number) => Section | undefined;
  hasDocument: () => boolean;
  isPDF: () => boolean;
  queueView: (record: boolean, force: boolean) => void;
}
export function createNoteList({
  card,
  annotations,
  list,
  search,
  count,
  filters,
  visible,
  section: sectionAt,
  hasDocument,
  isPDF,
  queueView
}: Options) {
  let filter: 'all' | 'review' | 'done' = 'all',
    selected = '',
    cardMap = new Map<string, HTMLElement>();
  function highlightCard(id: string, scroll = true) {
    if (selected !== id) {
      cardMap.get(selected)?.classList.remove('rn-current');
      selected = id;
    }
    const box = cardMap.get(id);
    if (!box) return;
    box.classList.add('rn-current');
    if (!scroll || !visible() || !list.clientHeight) return;
    const view = list.getBoundingClientRect(),
      r = box.getBoundingClientRect();
    if (
      r.top < view.top + 4 ||
      r.top > view.bottom - 55 ||
      (r.bottom > view.bottom && r.height < view.height - 40)
    ) {
      const label = box.previousElementSibling;
      const pad = label?.classList.contains('rn-section') ? (label as HTMLElement).offsetHeight + 12 : 10;
      list.scrollTop += r.top - view.top - pad;
    }
  }
  let windowStart = 0,
    shown: IndexedNote[] = [],
    positions = new Map<string, number>();
  function render() {
    const y = list.scrollTop,
      query = search.value.trim().toLowerCase();
    count.textContent = String(annotations.entries.length);
    filters.replaceChildren();
    for (const [key, label] of [
      ['all', '全部'],
      ['review', '待复习'],
      ['done', '已理解']
    ] as const) {
      const b = btn(
        label,
        label,
        () => {
          filter = key;
          windowStart = 0;
          render();
          list.scrollTop = 0;
          queueView(false, true);
        },
        filter === key ? 'rn-active' : ''
      );
      filters.append(b);
    }
    shown = annotations.entries.filter(
      ({ note: n }) =>
        (filter === 'all' || n[filter]) &&
        [n.quote, n.body, ...n.replies.map((x) => x.text)].join('\n').toLowerCase().includes(query)
    );
    positions = new Map(shown.map((e, i) => [e.key, i]));
    if (windowStart >= shown.length) windowStart = 0;
    drawCards(y);
  }
  const batchSize = 80;
  function ensureCard(id: string) {
    const index = positions.get(id);
    if (index === undefined || cardMap.has(id)) return;
    windowStart = Math.floor(index / batchSize) * batchSize;
    drawCards(0);
  }
  function drawCards(y: number) {
    const content = document.createDocumentFragment();
    cardMap = new Map();
    if (windowStart)
      content.append(
        btn('↑ 上一组', '上一组批注', () => {
          windowStart -= batchSize;
          drawCards(0);
          list.scrollTop = list.scrollHeight;
        })
      );
    let previous;
    for (const e of shown.slice(windowStart, windowStart + batchSize)) {
      const section = sectionAt(e.i);
      if (section && section.index !== previous) {
        previous = section.index;
        const label = el('div', 'rn-section', section.title);
        label.title = section.path;
        content.append(label);
      }
      const box = card(e);
      cardMap.set(e.key, box);
      content.append(box);
    }
    if (windowStart + batchSize < shown.length)
      content.append(
        btn('下一组 ↓', '下一组批注', () => {
          windowStart += batchSize;
          drawCards(0);
        })
      );
    list.replaceChildren(content);
    if (!shown.length) {
      const zero = el('div', 'rn-zero');
      zero.append(
        el(
          'strong',
          '',
          !hasDocument()
            ? '打开笔记或 PDF'
            : annotations.entries.length
              ? '没有符合条件的批注'
              : '选中文字，开始批注'
        ),
        el(
          'p',
          '',
          !hasDocument()
            ? '打开 .ipynb，或右键 PDF 选择「打开方式 → PDF 阅读批注」。'
            : annotations.entries.length
              ? '试试更换筛选条件或搜索词。'
              : isPDF()
                ? '在单页内拖选文字，选择颜色、下划线或评论。扫描件需要先识别文字。'
                : '在已渲染的 Markdown 或代码中拖选文字，然后选颜色、下划线或评论。'
        ),
        el('p', '', annotations.entries.length ? '' : '点击 ☆ 加入复习。点击摘录可跳回原文。')
      );
      list.append(zero);
    }
    list.scrollTop = y;
  }
  search.oninput = () => {
    windowStart = 0;
    render();
    list.scrollTop = 0;
    queueView(false, true);
  };

  return {
    render,
    highlightCard,
    ensureCard,
    get selected() {
      return selected;
    },
    reset() {
      filter = 'all';
      search.value = '';
      selected = '';
      windowStart = 0;
    },
    canFollow() {
      return (
        cardMap.size > 0 && !list.querySelector('textarea') && !search.value.trim() && filter === 'all'
      );
    },
    clearFilter() {
      if (filter !== 'all' || search.value) {
        filter = 'all';
        search.value = '';
        render();
      }
    }
  };
}
