import type { Snapshot } from '../../core/merge/three-way.ts';
import type { Note, Position } from '../../features/annotations/model.ts';

export type Pages = Map<number, Note[]>;
export interface Entry {
  page: number;
  note: Note;
}
export interface Backup {
  version: 1;
  hash: string;
  pages: [number, Note[]][];
  position?: Position;
  deleted?: string[];
}
export function index(pages: Pages) {
  const values = new Map<string, Entry>();
  for (const [page, list] of pages) for (const note of list) values.set(note.id, { page, note });
  return values;
}
export function toPages(values: Snapshot<Entry>) {
  const pages: Pages = new Map();
  for (const { page, note } of values.values()) {
    const list = pages.get(page) ?? [];
    list.push(note);
    pages.set(page, list);
  }
  return pages;
}
export function backupPages(data: unknown, hash: string, count: number): Pages {
  const backup = data as Partial<Backup> | null;
  if (backup?.version !== 1 || backup.hash !== hash || !Array.isArray(backup.pages))
    throw Error('备份不属于这份 PDF');
  const ids = new Set<string>(),
    pages: Pages = new Map();
  for (const [page, notes] of backup.pages) {
    if (!Number.isInteger(page) || page < 0 || page >= count || pages.has(page) || !Array.isArray(notes))
      throw Error('备份页码有误');
    for (const n of notes) {
      if (
        !n ||
        typeof n.id !== 'string' ||
        !n.id ||
        n.id.length > 256 ||
        ids.has(n.id) ||
        !Number.isInteger(n.start) ||
        n.start < 0 ||
        ![n.quote, n.left, n.right, n.body].every((value) => typeof value === 'string') ||
        !n.quote ||
        !['gold', 'mint', 'rose', 'blue', 'line'].includes(n.color) ||
        !Array.isArray(n.replies) ||
        n.replies.some((r) => typeof r?.text !== 'string')
      )
        throw Error('备份格式有误');
      ids.add(n.id);
    }
    pages.set(page, notes);
  }
  if (
    backup.deleted !== undefined &&
    (!Array.isArray(backup.deleted) || backup.deleted.some((id) => typeof id !== 'string' || ids.has(id)))
  )
    throw Error('备份删除记录无效');
  return pages;
}
