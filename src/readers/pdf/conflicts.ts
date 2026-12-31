import type { Entry } from './pages.ts';
import type { Controls } from '../../ui/dom.ts';
import type { Conflict, Choice } from '../../core/merge/three-way.ts';
import { COLORS } from '../../features/annotations/index.ts';

function describe(entry: Entry | undefined) {
  if (!entry) return '已删除';
  const { page, note } = entry;
  return [
    ['第 ' + (page + 1) + ' 页', COLORS[note.color], note.review && '待复习', note.done && '已理解']
      .filter(Boolean)
      .join(' · '),
    '「' + note.quote + '」',
    note.body,
    ...note.replies.map((r) => (r.author || '回复') + ' · ' + r.text)
  ]
    .filter(Boolean)
    .join('\n');
}

// Show untrusted comments as text. Escape and Cancel leave both stores intact.
export function chooseVersions(
  conflicts: readonly Conflict<Entry>[],
  { el, btn, signal, importing = false }: Controls & { signal: AbortSignal; importing?: boolean }
) {
  const left = importing ? '当前文档' : '数据库';
  const right = importing ? '备份' : '本窗口';
  const dialog = el('dialog', 'rn rn-conflicts');
  const title = '比较批注版本（' + conflicts.length + ' 条）';
  dialog.setAttribute('aria-label', title);
  dialog.append(el('strong', '', title));
  const list = el('div', 'rn-conflict-list');
  const fields = new Map<string, HTMLSelectElement>();
  for (const conflict of conflicts) {
    const row = el('section');
    const select = el('select');
    select.setAttribute('aria-label', '第 ' + (fields.size + 1) + ' 条批注的处理方式');
    if (conflict.left && conflict.right) select.add(new Option('保留两份', 'both'));
    for (const [side, label] of [
      ['left', left],
      ['right', right]
    ] as const) {
      const column = el('div');
      column.append(el('strong', '', label), el('p', '', describe(conflict[side])));
      row.append(column);
      select.add(new Option('采用' + label + (conflict[side] ? '版本' : '的删除操作'), side));
    }
    if (!conflict.left) select.value = 'right';
    fields.set(conflict.id, select);
    row.append(select);
    list.append(row);
  }
  const actions = el('div', 'rn-row');
  actions.append(
    btn('取消', '暂不合并', () => dialog.close()),
    btn('合并并保存', '应用所选版本', () => dialog.close('save'), 'rn-primary')
  );
  dialog.append(list, actions);
  document.body.append(dialog);
  return new Promise<Map<string, Choice> | null>((resolve) => {
    const cancel = () => dialog.close();
    dialog.onclose = () => {
      signal.removeEventListener('abort', cancel);
      dialog.remove();
      resolve(
        dialog.returnValue === 'save'
          ? new Map([...fields].map(([id, select]) => [id, select.value as Choice]))
          : null
      );
    };
    signal.addEventListener('abort', cancel, { once: true });
    dialog.showModal();
  });
}
