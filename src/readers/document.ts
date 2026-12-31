import type { Widget } from '@lumino/widgets';
import type { NoteCell, Position, Anchor } from '../features/annotations/model.ts';

interface Signal<T, A> {
  connect(fn: (sender: T, args: A) => void): void;
  disconnect(fn: (sender: T, args: A) => void): void;
}
interface Progress {
  readOnly?: boolean;
  getMetadata(key: string): Position | undefined;
  setMetadata(key: string, value: Position): void;
}
export interface Cell extends NoteCell {
  sharedModel?: { getSource(): string };
  metadataChanged?: Signal<Cell, { key?: string }>;
  contentChanged?: Signal<Cell, void>;
}
export interface ReadingTarget {
  cell: NoteCell;
  snap: Anchor;
  context?: string;
}
export interface ReaderContent extends Widget {
  widgets: readonly { model: Cell; node: HTMLElement }[];
  mounted?: Set<HTMLElement>;
  outerNode: HTMLElement;
  isPDF?: boolean;
  canSave?: boolean;
  saveLabel: string;
  positionStore?: Progress;
  viewModel?: { windowingActive?: boolean };
  activeCellIndex: number;
  activeCellChanged?: Signal<unknown, unknown>;
  setPage(index: number): void;
  scrollTo(y: number): void;
  scrollToItem(index: number, align: string, fraction: number): Promise<void>;
  refreshMarks?: (() => void) | null;
  flushPosition?: (() => void) | null;
  onNavigate?: ((index: number) => void) | null;
}
export interface ReaderDocument extends Widget {
  content: ReaderContent;
  revealed: Promise<void>;
  context: {
    ready: Promise<void>;
    path: string;
    contentsModel?: { writable: boolean };
    save(): Promise<void>;
    model: Progress & { cells?: { changed: Signal<unknown, unknown> } };
    saveState: Signal<unknown, string>;
  };
}
