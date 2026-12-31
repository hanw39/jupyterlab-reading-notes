import type { Position } from '../../features/annotations/model.ts';
import type { Backup } from './pages.ts';
import type { PdfSession } from './session.ts';
import type { Controls } from '../../ui/dom.ts';
import type { DocumentWidget } from '@jupyterlab/docregistry';
import type { ReaderContent } from '../document.ts';
interface SyncControls extends Controls {
  widget: DocumentWidget<ReaderContent>;
  store: PdfSession | undefined;
  hash: string;
  count: number;
  say: (msg: string) => void;
  status: (msg: string, error?: boolean) => void;
  changed: () => void;
}
import { RevisionConflict } from '../../core/storage/repository.ts';
import { chooseVersions } from './conflicts.ts';
import { backupPages } from './pages.ts';

export function attachSync({ widget, store, hash, count, el, btn, say, status, changed }: SyncControls) {
  const { content: book, context } = widget;
  const life = new AbortController();
  const { signal } = life;
  widget.disposed.connect(() => life.abort());
  const label = !store
    ? '数据库不可用 · 只读'
    : store.migrationWarning
      ? '旧记录迁移异常 · 请保留浏览器数据'
      : '本机 SQLite';
  book.saveLabel = label;
  let position = store?.position;
  let pending = 0,
    merging = false,
    notesFailed = false,
    positionFailed = false;

  const file = el('input');
  file.type = 'file';
  file.accept = '.json';
  file.hidden = true;
  const download = btn('导出', '导出 PDF 批注与进度', backup);
  const upload = btn('导入', '合并本文件的批注备份', () => file.click());
  const retry = btn(
    '重试保存',
    '重试保存',
    () => {
      if (!store) return;
      if (store.conflicted) merge();
      else save(notesFailed, positionFailed ? position : undefined);
    },
    'rn-primary'
  );

  function refresh() {
    if (signal.aborted) return;
    const failed = notesFailed || positionFailed || store?.conflicted;
    const busy = merging || pending > 0;
    book.canSave = !!store && !merging;
    download.disabled = !store;
    upload.disabled = !store || busy || !!failed;
    retry.hidden = !failed;
    retry.disabled = busy;
    retry.title = retry.textContent = store?.conflicted ? '处理冲突' : '重试保存';
    retry.setAttribute('aria-label', retry.title);
    if (merging) status('正在合并…');
    else if (store?.conflicted) status('其他窗口有更新 · 本窗口未保存', true);
    else if (busy) status('正在保存…');
    else if (failed) status(notesFailed ? '批注未保存，可重试或导出' : '进度未保存，可重试', true);
    else status(label, !store || store.migrationWarning);
  }

  async function save(withNotes: boolean, pos?: Position) {
    if (!store || signal.aborted) return;
    pending++;
    refresh();
    try {
      await store.save(withNotes ? store.pages : null, pos);
      if (withNotes) notesFailed = false;
      if (pos) positionFailed = false;
    } catch (error) {
      if (withNotes) notesFailed = true;
      if (pos) positionFailed = true;
      if (!signal.aborted)
        say(
          error instanceof RevisionConflict
            ? '其他窗口已更新批注，请点击「处理冲突」'
            : '未保存，请重试或导出备份'
        );
    } finally {
      pending--;
      refresh();
    }
  }

  function backup() {
    if (!store) return;
    book.flushPosition?.();
    const blob = new Blob([JSON.stringify(store.backup(position))], { type: 'application/json' });
    const link = el('a');
    link.download = context.path.split('/').pop() + '.notes.json';
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  async function merge(data: Backup | null = null) {
    if (!store || merging || signal.aborted) return;
    merging = true;
    refresh();
    try {
      const pos = data?.position;
      const restore =
        !position &&
        !!pos &&
        Number.isInteger(pos?.index) &&
        pos.index >= 0 &&
        pos.index < count &&
        pos.cellId === hash + '-' + pos.index &&
        Number.isFinite(pos.fraction) &&
        pos.fraction >= 0 &&
        pos.fraction <= 1;
      const plan = await store.prepare(data, restore ? pos : undefined);
      if (signal.aborted) return;
      const choices = plan.conflicts.length
        ? await chooseVersions(plan.conflicts, { el, btn, signal, importing: !!data })
        : new Map<string, never>();
      if (!choices || signal.aborted) return;
      const result = await plan.apply(choices);
      if (signal.aborted) return;
      if (restore) position = pos;
      notesFailed = false;
      changed();
      say(result || restore ? '已合并并保存' : data ? '原有批注已保留，无需更改' : '已同步最新批注');
    } catch (error) {
      if (!signal.aborted)
        say(
          error instanceof RevisionConflict
            ? '数据库又有更新，请重新处理冲突' + (data ? '，然后再次导入备份' : '')
            : data
              ? '导入失败，原有批注已保留，请检查备份后重试'
              : '合并失败，请重试或导出备份'
        );
    } finally {
      merging = false;
      refresh();
    }
  }

  file.onchange = async () => {
    const selected = file.files?.[0];
    file.value = '';
    if (!selected) return;
    try {
      const data = JSON.parse(await selected.text());
      backupPages(data, hash, count);
      if (upload.disabled) return say('请先完成当前保存，再导入备份');
      await merge(data);
    } catch {
      say('无法导入，请选择同一份 PDF 的有效批注备份');
    }
  };
  window.addEventListener(
    'beforeunload',
    (event) => {
      if (pending || merging || notesFailed || store?.conflicted) {
        event.preventDefault();
        event.returnValue = true;
      }
    },
    { signal }
  );
  refresh();
  return {
    controls: [download, upload, file, retry],
    saveNotes: () => save(true),
    positionStore: {
      getMetadata: () => position,
      setMetadata: (_: string, value: Position) => {
        position = value;
        save(false, value);
      }
    }
  };
}
