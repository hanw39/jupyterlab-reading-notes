import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import type { ReaderDocument, ReadingTarget } from './readers/document.ts';
import type { Color } from './features/annotations/model.ts';
import { createNoteList, type Section } from './ui/note-list.ts';
import type { Source } from './features/vocabulary/model.ts';
import { vocabularyRepository } from './infrastructure/repositories/vocabulary.ts';
import type { Request } from './infrastructure/http/client.ts';
import { observeCells } from './readers/notebook/watch.ts';
import { createHighlights } from './ui/highlights.ts';
import { tick, reveal } from './readers/navigation.ts';
import { createReadingController } from './readers/follow.ts';
import { Widget } from '@lumino/widgets';
import { LabIcon } from '@jupyterlab/ui-components';
import { anchor, resolve } from './features/annotations/anchor.ts';
import { markdown } from './ui/markdown.ts';
import { createVocabulary } from './features/vocabulary/panel.ts';
import { excerpt } from './features/dictionary/voice.ts';
import css from './styles/notes.css';
import { createNoteUI } from './ui/note-ui.ts';
import { AnnotationIndex, COLORS, noteKey } from './features/annotations/index.ts';
import { createAnnotationService } from './features/annotations/service.ts';
import { el, btn } from './ui/dom.ts';
import { indexOfRoot, surface } from './readers/text.ts';
import { registerPdf, factoryName } from './readers/pdf/register.ts';
import { createChat } from './integrations/codex/chat.ts';
const icon = new LabIcon({
  name: 'reading-notes:book',
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path class="jp-icon3" fill="#616161" d="M5 2h14a1 1 0 0 1 1 1v19l-8-5-8 5V3a1 1 0 0 1 1-1zm2 3v2h10V5zm0 4v2h7V9z"/></svg>'
});
export function activateWorkspace(app: JupyterFrontEnd, tracker: INotebookTracker, request: Request) {
  document.head.appendChild(el('style', '', css));
  const panel = new Widget();
  panel.id = 'jl-reading-notes';
  panel.title.icon = icon;
  panel.title.caption = '阅读批注 · 划线与复习';
  panel.addClass('rn');
  app.shell.add(panel, 'right', { rank: 420 });
  const head = el('div', 'rn-head'),
    top = el('div', 'rn-top'),
    count = el('span', 'rn-count');
  const search = el('input', 'rn-search');
  search.placeholder = '搜索原文、评论或解答';
  search.type = 'search';
  search.setAttribute('aria-label', search.placeholder);
  const filters = el('div', 'rn-filters'),
    list = el('div', 'rn-list'),
    footer = el('div', 'rn-footer');
  footer.textContent = '批注与阅读位置随笔记本一起保存';
  head.append(search, filters);
  panel.node.append(head, list, footer);
  const pop = el('div', 'rn rn-pop'),
    tip = el('div', 'rn rn-tip'),
    toast = el('div', 'rn rn-toast');
  for (const p of [pop, tip, toast]) {
    p.hidden = true;
    document.body.append(p);
  }
  toast.setAttribute('role', 'status');
  let timer: number,
    nb: ReaderDocument | null = null,
    hoverId = '',
    hideTimer: number | null = null,
    composing = false;
  function say(msg: string) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (toast.hidden = true), 3400);
  }
  function close() {
    pop.hidden = true;
    composing = false;
    pop.replaceChildren();
  }
  function position(p: HTMLElement, r: DOMRect) {
    p.hidden = false;
    const box = p.getBoundingClientRect();
    p.style.left =
      Math.max(6, Math.min(innerWidth - box.width - 8, (r.left + r.right - box.width) / 2)) + 'px';
    const y = r.top - box.height - 9;
    p.style.top = Math.max(6, Math.min(innerHeight - box.height - 6, y > 42 ? y : r.bottom + 9)) + 'px';
  }
  const isPDF = () => !!nb?.content?.isPDF;
  const unit = () => (isPDF() ? '页' : '格');
  const writable = () =>
    !!nb &&
    !nb.isDisposed &&
    (isPDF()
      ? !!nb.content.canSave
      : nb.context.contentsModel?.writable !== false && !nb.context.model.readOnly);
  const cells = () => (nb && !nb.isDisposed ? nb.content.widgets : []);
  const annotations = new AnnotationIndex();
  const { add, update } = createAnnotationService(
    (cell) => {
      if (writable() && cells().some((c) => c.model === cell)) return true;
      say('当前文档无法写入');
      return false;
    },
    (cell) => {
      annotations.refresh(
        cells().findIndex((c) => c.model === cell),
        cell
      );
      annotations.rebuild();
      paint();
      render();
    }
  );
  const { quoteInChat, showMessage, followAnswer, answerToolbar } = createChat({
    app,
    tracker,
    active: () => nb,
    selection: () => sidebar.selected,
    isComposing: () => composing,
    compose: () => {
      composing = true;
    },
    cells,
    unit,
    pop,
    tip,
    say,
    close,
    position,
    tick,
    annotations,
    writable,
    create,
    update,
    open,
    pinReading,
    reveal
  });
  const { card, editor, swatches } = createNoteUI({
    el,
    btn,
    owner: () => nb,
    selected: () => sidebar.selected,
    unit,
    position,
    render: () => render(),
    jump,
    update,
    showMessage,
    followAnswer,
    quoteInChat
  });
  const sidebar = createNoteList({
    card,
    annotations,
    list,
    search,
    count,
    filters,
    visible: () => panel.isVisible,
    section: (i): Section | undefined => cellView.sections[i],
    hasDocument: () => !!nb,
    isPDF,
    queueView
  });
  const { render, highlightCard, ensureCard } = sidebar;
  function open(id: string) {
    sidebar.clearFilter();
    vocabulary.notes();
    ensureCard(id);
    highlightCard(id, false);
    app.shell.activateById(panel.id);
    requestAnimationFrame(() => highlightCard(id));
  }
  const cellView = observeCells({
    active: () => nb,
    annotations,
    render,
    onViewport: () => {
      schedule();
      reading.onViewport();
    },
    onChange: () => {
      schedule();
      queueView();
    }
  });
  const { nearby, unwatch, rebuild } = cellView;
  const marks = createHighlights({
    cells,
    annotations,
    visible: () => nb?.content.mounted ?? nearby,
    indexOf: cellView.indexOf,
    locked: (): number | undefined => reading.lockedIndex(),
    onPin: (i, key) => {
      pinReading(i, key);
      open(key);
    }
  });
  const { paint, schedule, flash, hitAt } = marks;
  const reading = createReadingController({
    ready: app.restored,
    panel,
    head,
    search,
    list,
    tip,
    annotations,
    marks,
    sidebar,
    cellView,
    writable,
    say,
    open
  });
  const { remember, flush } = reading;
  function pinReading(index: number, key?: string): void {
    reading.pinReading(index, key);
  }
  function queueView(record = false, force = false): void {
    reading.queueView(record, force);
  }
  function connect() {
    const active = app.shell.currentWidget as ReaderDocument | null;
    const next =
      active && (active.content?.isPDF || tracker.has(active as unknown as NotebookPanel)) ? active : null;
    if (next === nb) return;
    reading.detach();
    unwatch();
    if (nb && !nb.isDisposed && !isPDF()) nb.context.model?.cells?.changed.disconnect(rebuild);
    marks.disconnect();
    close();
    tip.hidden = true;
    nb = next;
    sidebar.reset();
    footer.textContent =
      nb && isPDF() ? nb.content.saveLabel + ' · 可导出备份' : '批注与阅读位置随笔记本一起保存';
    rebuild();
    paint();
    if (!nb || nb.isDisposed) return;
    reading.attachTracking(nb);
    if (!isPDF()) {
      nb.context.model?.cells?.changed.connect(rebuild);
      marks.observe(nb.content.node);
      nb.context.ready.then(() => {
        if (nb === next) rebuild();
      });
    }
  }
  app.shell.currentChanged?.connect(connect);
  tracker.currentChanged.connect(connect);
  tracker.widgetAdded.connect(() => requestAnimationFrame(connect));
  const vocabulary = createVocabulary({
    el,
    btn,
    panel: panel.node,
    head,
    list,
    footer,
    top,
    count,
    pop,
    position,
    close,
    say,
    repository: vocabularyRepository(request),
    activate: () => app.shell.activateById(panel.id),
    jump: jumpWord
  });
  registerPdf(
    app,
    request,
    say,
    () => app.shell.activateById(panel.id),
    (widget) => {
      if (nb === (widget as Widget)) rebuild();
      else connect();
    }
  );
  async function jump(id: string) {
    if (!nb) return;
    const e = annotations.find(id);
    if (!e) return;
    const owner = nb;
    if (app.shell.currentWidget !== nb) app.shell.activateById(nb.id);
    pinReading(e.i, id);
    nb.content.activeCellIndex = e.i;
    try {
      await reveal(nb.content, e.i, 'center');
    } catch {}
    if (owner !== nb) return;
    highlightCard(id);
    paint();
    const hit = marks.find(id);
    const cell = cells()[e.i];
    if (!hit) {
      cell?.node.scrollIntoView({ block: 'center' });
      say('已定位到第 ' + (e.i + 1) + ' ' + unit() + '，请对照原摘录。');
      return;
    }
    const outer = nb.content.outerNode || nb.content.node,
      box = hit.range.getBoundingClientRect(),
      view = outer.getBoundingClientRect();
    if (box.top < view.top + 20 || box.bottom > view.bottom - 20)
      nb.content.scrollTo(
        Math.max(0, outer.scrollTop + (box.top + box.bottom - view.top - view.bottom) / 2)
      );
    flash(hit.range);
    remember(e.i, (box.top - cell.node.getBoundingClientRect().top) / Math.max(1, cell.node.offsetHeight));
  }
  async function jumpWord(source: Source) {
    try {
      const pdf = source.kind === 'pdf';
      const matches = (widget: Widget | null): widget is ReaderDocument => {
        const w = widget as ReaderDocument | null;
        return (
          !!w &&
          !w.isDisposed &&
          !!w.content?.isPDF === pdf &&
          (w.context?.path === source.path || w.content?.widgets?.some((c) => c.model?.id === source.cell))
        );
      };
      let owner = matches(nb) ? nb : [...app.shell.widgets('main')].find(matches);
      if (!owner)
        owner = (await app.commands.execute('docmanager:open', {
          path: source.path,
          factory: pdf ? factoryName : 'Notebook'
        })) as ReaderDocument;
      if (!owner?.context) throw Error();
      app.shell.activateById(owner.id);
      await Promise.all([owner.context.ready, owner.revealed]);
      for (let i = 0; i < 600 && pdf && !owner.content.isPDF && !owner.isDisposed; i++) await tick();
      connect();
      if (nb !== owner || owner.isDisposed || isPDF() !== pdf) throw Error();
      const i = cells().findIndex((c) => c.model.id === source.cell);
      if (i < 0) {
        say('原文已变化，无法定位该词。');
        return;
      }
      pinReading(i);
      nb.content.activeCellIndex = i;
      await reveal(nb.content, i, 'center');
      await tick();
      if (nb !== owner) return;
      const cell = cells()[i],
        root = surface(cell);
      const idx = root && indexOfRoot(root),
        at = idx ? resolve(idx.text, source) : -1;
      const range = idx && at >= 0 ? idx.range(at, at + source.quote.length) : null;
      if (!range) {
        say('已到第 ' + (i + 1) + ' ' + unit() + '，未找到原词。');
        return;
      }
      const outer = nb.content.outerNode || nb.content.node,
        box = range.getBoundingClientRect(),
        view = outer.getBoundingClientRect();
      nb.content.scrollTo(Math.max(0, outer.scrollTop + box.top - view.top - view.height * 0.32));
      flash(range);
      remember(i, (box.top - cell.node.getBoundingClientRect().top) / Math.max(1, cell.node.offsetHeight));
    } catch {
      say('无法打开原文，若文件已移动，请先手动打开。');
    }
  }
  function create(sel: ReadingTarget, color: Color, body = '') {
    const { cell, snap } = sel;
    const result = add(cell, snap, color, body);
    if (!result) return;
    const { note, existing } = result;
    pinReading(
      cells().findIndex((c) => c.model === cell),
      noteKey(cell, note)
    );
    close();
    if (cell.type !== 'code') window.getSelection()?.removeAllRanges();
    if (body || existing) open(noteKey(cell, note));
    else say('已添加' + COLORS[color] + ' · 点右侧书签查看批注');
  }
  function toolbar(sel: ReadingTarget, r: DOMRect) {
    pop.replaceChildren();
    pop.className = 'rn rn-pop';
    tip.hidden = true;
    pop.append(
      swatches((c) => create(sel, c)),
      el('i', 'rn-divider'),
      btn('评论', '添加评论', () => {
        composing = true;
        pop.replaceChildren();
        pop.classList.add('rn-compose');
        pop.append(el('div', 'rn-excerpt', sel.snap.quote));
        editor(
          pop,
          JSON.stringify(['new', sel.cell.id, sel.snap.start, sel.snap.quote]),
          '',
          (v) => create(sel, 'gold', v),
          close,
          '保存评论',
          undefined,
          r
        );
        position(pop, r);
      }),
      btn('查词', '离线查词并加入生词本', () => {
        const index = cells().findIndex((c) => c.model === sel.cell);
        if (index < 0) {
          close();
          return;
        }
        if (!nb) return;
        const source: Source = {
          ...sel.snap,
          context: sel.context ?? sel.snap.quote,
          cell: sel.cell.id,
          index,
          path: nb.context.path,
          kind: isPDF() ? 'pdf' : 'notebook'
        };
        vocabulary.lookup(source, r, () => quoteInChat(sel.cell, sel.snap.quote, sel.snap));
      }),
      btn(
        '问 Codex',
        '引用选文到左侧 Codex，继续输入问题',
        () => quoteInChat(sel.cell, sel.snap.quote, sel.snap),
        'rn-primary'
      )
    );
    position(pop, r);
  }
  function selection() {
    if (!nb || nb.isDisposed || composing || app.shell.currentWidget !== nb) return;
    const s = window.getSelection();
    if (!s?.rangeCount || s.isCollapsed) return;
    const range = s.getRangeAt(0);
    const startNode = range.startContainer;
    const element = startNode instanceof Element ? startNode : startNode.parentElement;
    const node = element?.closest('.jp-Cell,.rn-sheet');
    if (!node) return;
    const c = cells()[cellView.indexOf(node) ?? -1];
    const root = surface(c);
    if (!root || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
    const idx = indexOfRoot(root);
    let a = idx.offset(range.startContainer, range.startOffset),
      b = idx.offset(range.endContainer, range.endOffset);
    if (a < 0 || b <= a) return;
    while (a < b && /\s/.test(idx.text[a])) a++;
    while (b > a && /\s/.test(idx.text[b - 1])) b--;
    if (b <= a) return;
    if (b - a > 8000) {
      say('请将选文缩短到 8000 字以内');
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect.height) return;
    toolbar({ cell: c.model, snap: anchor(idx.text, a, b), context: excerpt(idx.text, a, b) }, rect);
  }
  document.addEventListener(
    'pointerup',
    (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.button === 0 && e.target.closest?.('.jp-chat-message-container'))
        requestAnimationFrame(answerToolbar);
      if (e.button === 0 && nb?.content.node.contains(e.target) && !e.target.closest('.rn-pin'))
        requestAnimationFrame(selection);
    },
    true
  );
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!(e.target instanceof Node)) return;
      if (!pop.contains(e.target)) close();
      if (!tip.contains(e.target)) tip.hidden = true;
    },
    true
  );
  document.addEventListener(
    'keyup',
    (e) => {
      if (e.key === 'Escape') {
        close();
        tip.hidden = true;
      } else if (e.shiftKey && e.key.startsWith('Arrow')) selection();
    },
    true
  );
  pop.addEventListener('mousedown', (e) => {
    if (e.target instanceof Element && e.target.closest('button')) e.preventDefault();
  });
  for (const p of [panel.node, pop])
    p.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && nb && !nb.isDisposed) {
        e.preventDefault();
        if (isPDF()) {
          flush();
          return;
        }
        nb.context.save().catch(() => say('笔记本未能保存，请检查文件状态'));
      }
      e.stopPropagation();
    });
  document.addEventListener(
    'scroll',
    (e) => {
      if (!(e.target instanceof Node) || !nb?.node.contains(e.target)) return;
      tip.hidden = true;
      if (!composing) close();
    },
    true
  );
  window.addEventListener('resize', () => {
    tip.hidden = true;
    if (!composing) close();
    schedule();
  });
  function delayHide() {
    clearTimeout(hideTimer ?? undefined);
    hideTimer = setTimeout(() => {
      tip.hidden = true;
      hideTimer = null;
    }, 230);
  }
  tip.onmouseenter = () => {
    clearTimeout(hideTimer ?? undefined);
    hideTimer = null;
  };
  tip.onmouseleave = delayHide;
  document.addEventListener(
    'pointermove',
    (e) => {
      if (!(e.target instanceof Node)) return;
      if (!pop.hidden || e.buttons || tip.contains(e.target)) return;
      if (!nb?.content.node.contains(e.target)) {
        if (!tip.hidden && !hideTimer) delayHide();
        return;
      }
      const hit = hitAt(e);
      if (!hit) {
        if (!tip.hidden && !hideTimer) delayHide();
        return;
      }
      clearTimeout(hideTimer ?? undefined);
      hideTimer = null;
      const n = hit.note;
      if (!tip.hidden && hoverId === hit.key) return;
      hoverId = hit.key;
      const text = n.body || n.replies.at(-1)?.text;
      tip.replaceChildren(
        el('strong', '', COLORS[n.color] + ' · 阅读批注'),
        text ? markdown(text, 'rn-excerpt') : el('div', 'rn-excerpt', n.quote),
        btn('查看与回复 →', '展开批注', () => {
          tip.hidden = true;
          open(hit.key);
        })
      );
      position(tip, hit.range.getBoundingClientRect());
    },
    true
  );
  app.commands.addCommand('reading-notes:show', {
    label: '阅读批注',
    execute: () => app.shell.activateById(panel.id)
  });
  app.commands.addCommand('reading-notes:annotate', { label: '批注选中文字', execute: selection });
  app.commands.addKeyBinding({
    command: 'reading-notes:annotate',
    keys: ['Accel Alt H'],
    selector: '.jp-Notebook'
  });
  render();
  connect();
  app.restored.then(connect);
}
