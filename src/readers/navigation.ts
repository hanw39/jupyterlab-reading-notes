import { locate, progressKey } from '../features/reading/tracking.ts';
import type { ReaderContent, ReaderDocument } from './document.ts';
export interface Tracking {
  interacted: boolean;
  restoring: boolean;
  scrolled?: boolean;
  lock: null | { index: number; id?: string };
}

export const tick = () => new Promise((ok) => requestAnimationFrame(ok));
// In non-windowed JupyterLab the attached node may have no windowed-list index.
// Scrolling the known node directly avoids waiting for a selector that never appears.
export async function reveal(book: ReaderContent, index: number, align: string) {
  const node = book.widgets[index]?.node,
    outer = book.outerNode;
  if (
    !book.isPDF &&
    node?.isConnected &&
    outer &&
    (!book.viewModel?.windowingActive || node.dataset.windowedListIndex === undefined)
  ) {
    const rect = node.getBoundingClientRect(),
      view = outer.getBoundingClientRect();
    const offset = align === 'center' ? (view.height - rect.height) / 2 : view.height * 0.32;
    book.scrollTo(Math.max(0, outer.scrollTop + rect.top - view.top - offset));
    await tick();
    return;
  }
  await book.scrollToItem(index, align, 0.32);
}

interface RestoreOptions {
  ready: Promise<unknown>;
  validState: (s: Tracking) => boolean;
  remembering: () => boolean;
  unit: () => string;
  say: (msg: string) => void;
  readingState: (index: number) => void;
  queueView: (record?: boolean, force?: boolean) => void;
}
export function createRestorer({
  ready,
  validState,
  remembering,
  unit,
  say,
  readingState,
  queueView
}: RestoreOptions) {
  const restored = new WeakSet<ReaderDocument>();
  async function restore(owner: ReaderDocument, state: Tracking) {
    const valid = () => validState(state) && !owner.isDisposed && owner.isVisible && !state.interacted;
    await Promise.all([ready, owner.context.ready, owner.revealed]);
    if (!valid()) return;
    await tick();
    await tick();
    if (!valid()) return;
    const saved = locate(
      owner.content.widgets.map((c) => c.model),
      (owner.content.positionStore || owner.context.model).getMetadata(progressKey)
    );
    if (!remembering() || restored.has(owner) || !saved || location.hash) {
      queueView();
      return;
    }
    const { index, fraction } = saved;
    const book = owner.content,
      outer = book.outerNode || book.node;
    // Long notebooks can attach rows in idle batches. Closing the initial kernel
    // chooser also restores focus, so wait until that focus change has completed.
    if (!book.isPDF) {
      const start = performance.now();
      while (valid() && remembering()) {
        const row = book.widgets[index]?.node;
        const loading = !book.viewModel?.windowingActive && !row?.isConnected;
        const modal = document.querySelector('.jp-Dialog,dialog[open]');
        if (!modal && !loading && performance.now() - start > 200) break;
        if (performance.now() - start > 30000 && !modal) break;
        await new Promise((resolve) => setTimeout(resolve, modal ? 200 : 65));
      }
      await tick();
      if (!valid() || !remembering() || location.hash) return;
    }
    restored.add(owner);
    state.restoring = true;
    try {
      book.activeCellIndex = index;
      await reveal(book, index, 'start');
      // The windowed list measures new rows after attaching them. Correct the final offset.
      for (const ms of [0, 125, 350]) {
        if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
        await tick();
        if (!valid() || !state.restoring || !remembering()) return;
        const rect = owner.content.widgets[index]?.node.getBoundingClientRect(),
          view = outer.getBoundingClientRect();
        if (!rect?.height) continue;
        const offset = rect.top + rect.height * fraction - view.top - view.height * 0.32;
        if (Math.abs(offset) > 2) book.scrollTo(Math.max(0, outer.scrollTop + offset));
      }
      if (valid()) {
        if (!book.isPDF && book.activeCellIndex !== index) book.activeCellIndex = index;
        state.lock = { index };
        readingState(index);
        say(
          (saved.approx ? '原单元格已变化，已回到附近的第 ' : '已回到上次阅读的第 ') +
            (index + 1) +
            ' ' +
            unit()
        );
      }
    } catch {
      /* A new navigation may legitimately supersede scrollToItem. */
    } finally {
      state.restoring = false;
      if (validState(state)) queueView(false, true);
    }
  }
  return restore;
}
