// Cell metadata stays portable. Only the in-memory index needs a compound key.
export const KEY = 'reading_notes_v1';
export const COLORS = { gold: '重点', mint: '理解', blue: '知识点', rose: '疑问', line: '下划线' };

export function noteKey(cell, note) {
  return JSON.stringify([cell.id, note.id]);
}

export function read(cell) {
  const data = cell?.getMetadata(KEY);
  if (!Array.isArray(data)) return [];
  return data.filter(n => n && Object.hasOwn(COLORS, n.color) &&
    ['id', 'quote', 'left', 'right'].every(k => typeof n[k] === 'string') &&
    Array.isArray(n.replies) && n.replies.every(r => typeof r?.text === 'string'));
}

export class AnnotationIndex {
  rows = new Map();
  entries = [];
  byKey = new Map();

  refresh(i, cell) {
    const row = read(cell).map(note => ({ cell, i, note, key: noteKey(cell, note) }));
    if (row.length) this.rows.set(i, row);
    else this.rows.delete(i);
  }

  rebuild() {
    this.entries = [...this.rows.values()].flat().sort((a, b) =>
      a.i - b.i || a.note.start - b.note.start);
    this.byKey = new Map(this.entries.map(entry => [entry.key, entry]));
  }

  collect(widgets) {
    this.rows.clear();
    widgets.forEach(({model}, i) => this.refresh(i, model));
    this.rebuild();
  }

  find(key) {
    return this.byKey.get(key);
  }
}
