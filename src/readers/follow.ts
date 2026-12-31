import type { Widget } from '@lumino/widgets';
import type { Position } from '../features/annotations/model.ts';
import type { AnnotationIndex } from '../features/annotations/index.ts';
import type { ReaderDocument } from './document.ts';
import type { observeCells } from './notebook/watch.ts';
import type { createHighlights } from '../ui/highlights.ts';
import type { createNoteList } from '../ui/note-list.ts';
import { createRestorer, type Tracking } from './navigation.ts';
import { progressKey, clamp, readingPoint, distance } from '../features/reading/tracking.ts';
import { btn, el } from '../ui/dom.ts';

interface Options {
  ready: Promise<unknown>;
  panel: Widget;
  head: HTMLElement;
  search: HTMLElement;
  list: HTMLElement;
  tip: HTMLElement;
  annotations: AnnotationIndex;
  marks: ReturnType<typeof createHighlights>;
  sidebar: ReturnType<typeof createNoteList>;
  cellView: ReturnType<typeof observeCells>;
  writable: () => boolean;
  say: (message: string) => void;
  open: (key: string) => void;
}

export function createReadingController({
  ready,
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
}: Options) {
  let nb: ReaderDocument | null = null;
  const isPDF = () => !!nb?.content.isPDF;
  const unit = () => (isPDF() ? '页' : '格');
  const cells = () => (nb && !nb.isDisposed ? nb.content.widgets : []);
  const { schedule, hitAt, flash } = marks;
  const { nearby } = cellView;
  const { highlightCard, ensureCard } = sidebar;
  const storage = (owner: ReaderDocument) => owner.content.positionStore || owner.context.model;
  // Keep presentation preferences local. Only the portable reading position goes in the notebook.
  function preference(key: string) {
    try {
      return localStorage.getItem('rn:' + key) !== 'off';
    } catch {
      return true;
    }
  }
  function toggle(title: string, key: string, callback: (on: boolean) => void) {
    const b = btn(
      title,
      title,
      () => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        b.setAttribute('aria-pressed', String(on));
        try {
          localStorage.setItem('rn:' + key, on ? 'on' : 'off');
        } catch {}
        callback(on);
      },
      'rn-toggle'
    );
    b.setAttribute('aria-pressed', String(preference(key)));
    return b;
  }
  const following = () => followBtn.getAttribute('aria-pressed') === 'true';
  const remembering = () => memoryBtn.getAttribute('aria-pressed') === 'true';
  const followBtn = toggle('自动跟随', 'follow', (on) => {
    if (on) {
      manualUntil = 0;
      queueView(false, true);
    } else say('已暂停跟随，可自由浏览批注');
  });
  const memoryBtn = toggle('记住位置', 'remember', (on) => {
    if (on) {
      queueView(true);
      say(nb && isPDF() ? nb.content.saveLabel : '阅读位置将随笔记本保存');
    } else {
      clearTimeout(saveTimer);
      pending = null;
      say('已暂停记录和恢复，保留上次保存的位置');
    }
  });
  memoryBtn.title = '把阅读位置写入笔记本，分享文件时会一同分享';
  followBtn.title = '让右侧批注随正文滚动';
  const prefs = el('div', 'rn-prefs'),
    readout = el('div', 'rn-readout');
  const chapterLabel = el('span', 'rn-location'),
    progressLabel = el('span', 'rn-number');
  const track = el('div', 'rn-track'),
    fill = el('div', 'rn-progress');
  track.append(fill);
  readout.append(chapterLabel, progressLabel);
  prefs.append(followBtn, memoryBtn);
  head.insertBefore(readout, search);
  head.insertBefore(track, search);
  head.insertBefore(prefs, search);
  let stopTracking = () => {},
    saveTimer: number,
    pending: Position | null = null,
    viewFrame = 0,
    needsSave = false,
    forceFollow = false;
  let manualUntil = 0,
    tracking: Tracking | null = null;
  function readingState(i: number) {
    const size = cells().length,
      valid = !!nb && i >= 0 && i < size;

    if (nb && valid && isPDF()) nb.content.setPage(i);
    const section = cellView.sections[i];
    const title =
      valid && nb ? (section?.index >= 0 ? section.title : nb.context.path.split('/').pop()) : '';
    chapterLabel.textContent = title ?? '';
    chapterLabel.title =
      valid && nb ? nb.context.path.split('/').pop() + ' · ' + (section?.path || '') : '';
    progressLabel.textContent = valid ? '第 ' + (i + 1) + ' / ' + size + ' ' + unit() : '';
    fill.style.width = valid ? ((i + 1) / size) * 100 + '%' : '0';
    readout.hidden = track.hidden = !valid;
  }
  function flush() {
    clearTimeout(saveTimer);
    const pos = pending;
    pending = null;
    if (!nb || !pos || !remembering() || !writable()) return;
    const model = storage(nb);
    if (!model || model.readOnly) return;
    const before = model.getMetadata(progressKey);
    if (before?.cellId === pos.cellId && before.index === pos.index && before.fraction === pos.fraction)
      return;
    model.setMetadata(progressKey, pos);
  }
  function remember(i: number, fraction: number) {
    const cell = cells()[i]?.model;
    if (!cell || !remembering()) return;
    pending = { cellId: cell.id, index: i, fraction: Math.round(clamp(fraction) * 1000) / 1000 };
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 650);
  }
  function visible() {
    if (!nb || nb.isDisposed || !nb.isVisible || !cells().length) return null;
    const outer = nb.content.outerNode || nb.content.node,
      view = outer.getBoundingClientRect();
    if (view.height < 1) return null;
    const y = readingPoint(view, outer),
      rows = [];
    // Only measure mounted, visible cells. Long notebooks can have thousands of models.
    const nodes = nb.content.mounted || nearby;
    for (const node of nodes) {
      const i = cellView.indexOf(node);
      if (i === undefined || !node.isConnected) continue;
      const rect = node.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > view.top && rect.top < view.bottom) rows.push({ i, rect });
    }
    if (!rows.length) return null;
    rows.sort((a, b) => distance(a.rect, y) - distance(b.rect, y));
    return { y, view, rows };
  }
  function syncView(record = false, force = false) {
    const data = visible();
    if (!data) return;
    const { y, view, rows } = data;
    let row = rows[0];
    if (tracking?.lock) {
      const fixed = rows.find((r) => r.i === tracking?.lock?.index);
      if (fixed) row = fixed;
    }
    readingState(row.i);
    if (record && !tracking?.restoring) remember(row.i, (y - row.rect.top) / row.rect.height);
    if (list.hidden || !following() || !panel.isVisible || !sidebar.canFollow()) return;
    if (!force && performance.now() < manualUntil) return;

    let closest = null,
      best = Infinity;
    for (const r of rows)
      for (const e of annotations.rows.get(r.i) || []) {
        const rect = marks.geometry.get(e.key)?.getBoundingClientRect();
        const target = rect?.height ? rect : r.rect;
        if (target.bottom < view.top || target.top > view.bottom) continue;
        let score = distance(target, y);
        if (tracking?.lock?.id === e.key) score = -2;
        else if (tracking?.lock?.index === e.i) score = -1;
        if (score < best) {
          best = score;
          closest = e.key;
        }
      }
    // Keep every card available, even in stretches where there is no annotation.
    if (closest) {
      ensureCard(closest);
      highlightCard(closest);
    } else if (!tracking?.lock) highlightCard('', false);
  }
  function queueView(record = false, force = false) {
    needsSave ||= record;
    forceFollow ||= force;
    if (!viewFrame)
      viewFrame = requestAnimationFrame(() => {
        const save = needsSave,
          force = forceFollow;
        needsSave = false;
        forceFollow = false;
        viewFrame = 0;
        syncView(save, force);
      });
  }
  function pinReading(i: number, id = '') {
    if (!tracking || !cells()[i]) return;
    tracking.restoring = false;
    tracking.interacted = true;
    tracking.lock = { index: i, id };
    manualUntil = 0;
    readingState(i);
    remember(i, 0);
    if (id) {
      ensureCard(id);
      highlightCard(id);
    } else queueView(false, true);
  }
  const restore = createRestorer({
    ready,
    validState: (state) => tracking === state,
    remembering,
    unit,
    say,
    readingState,
    queueView
  });
  function attachTracking(owner: ReaderDocument) {
    nb = owner;
    memoryBtn.title = isPDF() ? owner.content.saveLabel : '把阅读位置写入笔记本，分享文件时会一同分享';
    const book = owner.content,
      outer = book.outerNode || book.node;
    const state: Tracking = { interacted: false, restoring: false, lock: null };
    tracking = state;
    const controller = new AbortController(),
      opts = { passive: true, signal: controller.signal, capture: true };
    const engage = () => {
      state.interacted = true;
      state.restoring = false;
      state.lock = null;
    };
    function scroll() {
      if (state.restoring) return;
      state.scrolled = state.interacted && !state.lock;
      queueView(state.scrolled);
    }
    function click(e: MouseEvent) {
      if (!(e.target instanceof Element)) return;
      if (
        e.button !== 0 ||
        e.detail > 1 ||
        e.target.closest('a,button,input,textarea,select,summary,.jp-Cell-toolbar') ||
        !window.getSelection()?.isCollapsed
      )
        return;
      const target = e.target.closest('.jp-Cell,.rn-sheet');
      if (!target) return;
      const i = cellView.indexOf(target);
      if (i === undefined) return;
      const hit = hitAt(e);
      if (hit) {
        tip.hidden = true;
        pinReading(i, hit.key);
        open(hit.key);
        flash(hit.range);
      } else {
        pinReading(i);
        if (book.isPDF) {
          const rect = cells()[i].node.getBoundingClientRect();
          remember(i, (e.clientY - rect.top) / Math.max(1, rect.height));
        }
      }
    }
    function active() {
      if (state.interacted && !state.restoring && !state.lock && book.activeCellIndex >= 0)
        pinReading(book.activeCellIndex);
    }
    function saving(_: unknown, status: string) {
      if (status !== 'started') return;
      if (needsSave) {
        needsSave = false;
        syncView(true);
      }
      flush();
    }
    for (const evt of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
      book.node.addEventListener(evt, engage, opts);
    book.node.addEventListener('click', click, opts);
    outer.addEventListener('scroll', scroll, { signal: controller.signal, passive: true });
    book.activeCellChanged?.connect(active);
    if (book.isPDF) {
      book.refreshMarks = () => {
        schedule();
        queueView(state.scrolled && !state.restoring && !state.lock);
      };
      book.flushPosition = () => {
        if (needsSave) syncView(true);
        flush();
      };
      window.addEventListener('pagehide', book.flushPosition, { signal: controller.signal });
      book.onNavigate = (i) => pinReading(i);
    }
    owner.context.saveState.connect(saving);
    const resize = new ResizeObserver(() => queueView());
    resize.observe(outer);
    stopTracking = () => {
      if (needsSave) syncView(true);
      if (book.isPDF) {
        book.refreshMarks = null;
        book.onNavigate = null;
        book.flushPosition = null;
      }
      flush();
      controller.abort();
      resize.disconnect();
      if (!owner.isDisposed) {
        book.activeCellChanged?.disconnect(active);
        owner.context.saveState.disconnect(saving);
      }
      cancelAnimationFrame(viewFrame);
      viewFrame = 0;
      needsSave = forceFollow = false;
      tracking = null;
      stopTracking = () => {};
    };
    restore(owner, state).catch(() => {
      state.restoring = false;
    });
  }
  const listSize = new ResizeObserver(() => {
    if (list.clientHeight) queueView();
  });
  listSize.observe(list);
  list.addEventListener(
    'wheel',
    () => {
      manualUntil = performance.now() + 2400;
    },
    { passive: true }
  );

  return {
    attachTracking,
    remember,
    flush,
    pinReading,
    queueView,
    lockedIndex: (): number | undefined => tracking?.lock?.index,
    onViewport() {
      queueView(tracking?.scrolled && !tracking?.lock && !tracking?.restoring);
    },
    detach() {
      stopTracking();
      nb = null;
      manualUntil = 0;
      readingState(-1);
    }
  };
}
