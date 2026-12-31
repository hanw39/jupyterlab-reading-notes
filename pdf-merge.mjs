// A missing ID in a normal v1 backup is not evidence of a deletion.
// Live reconciliation has an acknowledged baseline and can infer deletes.
function index(pages) {
  const notes = new Map();
  for (const [page, list] of pages) {
    for (const note of list) notes.set(note.id, { page, note });
  }
  return notes;
}

function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
}

export function deletedIds(base, pages) {
  const present = index(pages);
  return [...index(base).keys()].filter(id => !present.has(id));
}

export async function mergePages(current, incoming, choose, { base, deleted = [] } = {}) {
  const result = index(current);
  const local = index(incoming);
  const original = base && index(base);
  const conflicts = [];
  const ids = new Set([...local.keys(), ...(original ? original.keys() : deleted)]);
  const put = (id, entry) => entry ? result.set(id, entry) : result.delete(id);
  let changed = false;

  for (const id of ids) {
    const left = result.get(id);
    const right = local.get(id);
    if (same(left, right)) continue;
    if (original && same(original.get(id), right)) continue;
    if (original ? same(original.get(id), left) : !left) {
      put(id, right);
      changed = true;
    } else {
      conflicts.push({id, left, right});
    }
  }

  if (conflicts.length) {
    const choices = await choose(conflicts);
    if (!choices) return null;
    for (const {id, left, right} of conflicts) {
      const choice = choices.get(id);
      if (choice === 'left') continue;
      if (choice === 'right') {
        put(id, right);
      } else if (choice === 'both' && left && right) {
        const copy = crypto.randomUUID();
        put(copy, {page: right.page, note: {...right.note, id: copy}});
      } else {
        throw Error('请选择要保留的批注版本');
      }
      changed = true;
    }
  }

  const pages = new Map();
  for (const {page, note} of result.values()) {
    if (!pages.has(page)) pages.set(page, []);
    pages.get(page).push(note);
  }
  return { pages, changed };
}
