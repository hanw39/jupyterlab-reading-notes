import type { Anchor, Note, NoteCell, Color } from './model.ts';
import { read, KEY } from './index.ts';
export function createAnnotationService(
  canEdit: (cell: NoteCell) => boolean,
  changed: (cell: NoteCell) => void
) {
  function write(cell: NoteCell, notes: Note[]) {
    if (!canEdit(cell)) return false;
    if (notes.length) cell.setMetadata(KEY, notes);
    else cell.deleteMetadata(KEY);
    changed(cell);
    return true;
  }
  function update(cell: NoteCell, id: string, fn: (note: Note) => Note | null) {
    const notes = read(cell),
      i = notes.findIndex((n) => n.id === id);
    if (i < 0) return false;
    const val = fn({ ...notes[i] });
    if (val) notes[i] = val;
    else notes.splice(i, 1);
    return write(cell, notes);
  }
  function add(cell: NoteCell, snap: Anchor, color: Color, body = '') {
    const notes = read(cell);
    let existing = notes.find((n) => n.quote === snap.quote && n.start === snap.start);
    const { quote, left, right, start } = snap;
    const note: Note = existing
      ? { ...existing }
      : {
          quote,
          left,
          right,
          start,
          id: crypto.randomUUID(),
          body: '',
          replies: [],
          review: false,
          done: false,
          color
        };
    if (!body || !existing) note.color = color;
    if (body) {
      if (!note.body) note.body = body;
      else note.replies = [...note.replies, { text: body, ai: false }];
    }
    if (existing) notes[notes.indexOf(existing)] = note;
    else notes.push(note);
    return write(cell, notes) ? { note, existing: !!existing } : null;
  }
  return { add, update };
}
