import type { Widget } from '@lumino/widgets';
import type { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { AnnotationIndex } from '../../features/annotations/index.ts';
import type { createAnnotationService } from '../../features/annotations/service.ts';
import type { NoteCell, Anchor, Reply, Color } from '../../features/annotations/model.ts';
import type { ReaderContent, ReaderDocument, ReadingTarget } from '../../readers/document.ts';
import type { Answer, ChatModel } from './answers.ts';
import type { Popup } from '../../ui/dom.ts';

interface ChatPanel extends Widget {
  current?: Widget & { model: ChatModel };
}
interface Draft {
  block: string;
  cell: NoteCell;
  owner: ReaderDocument;
  snap: Anchor | null;
}
interface Origin extends Omit<Draft, 'owner' | 'cell'> {
  cell: WeakRef<NoteCell>;
  owner: WeakRef<ReaderDocument>;
}
interface Options extends Omit<Popup, 'el' | 'btn'> {
  app: JupyterFrontEnd;
  tracker: INotebookTracker;
  active: () => ReaderDocument | null;
  selection: () => string;
  isComposing: () => boolean;
  compose: () => void;
  cells: () => ReaderContent['widgets'];
  unit: () => string;
  tip: HTMLElement;
  tick: () => Promise<unknown>;
  annotations: AnnotationIndex;
  writable: () => boolean;
  create: (target: ReadingTarget, color: Color) => void;
  update: ReturnType<typeof createAnnotationService>['update'];
  open: (key: string) => void;
  pinReading: (index: number) => void;
  reveal: (book: ReaderContent, index: number, align: string) => Promise<void>;
}
import { withQuote } from './quote.ts';
import { answerAt, asMarkdown, chatPath, originFor } from './answers.ts';
import { el, btn } from '../../ui/dom.ts';

export function createChat({
  app,
  tracker,
  active,
  selection,
  isComposing,
  compose,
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
}: Options) {
  const origins = new WeakMap<ChatModel, Origin[]>();
  let preparingQuote = false;
  async function quoteInChat(cell: NoteCell, text: string, snap: Anchor | null = null) {
    const index = cells().findIndex((c) => c.model === cell);
    const current = active();
    if (index < 0 || !text || !current) return;
    const filename = current.context.path.split('/').pop() ?? '',
      code = cell.type === 'code';
    const block = withQuote('', filename, index + 1, text, code, unit());
    await sendDraft(block, { owner: current, cell, snap, block }, code);
  }
  async function sendDraft(block: string, origin: Draft | null = null, code = false) {
    if (preparingQuote) return;
    const chat = chatPanel();
    if (!chat) {
      say('未找到左侧 Jupyter Chat，请启用 Jupyter AI 后再试。');
      return;
    }
    preparingQuote = true;
    close();
    tip.hidden = true;
    if (!code) window.getSelection()?.removeAllRanges();
    const frameTick = () => new Promise((ok) => requestAnimationFrame(ok));
    try {
      app.shell.activateById(chat.id);
      if (!chat.current) {
        await app.commands.execute('jupyterlab-chat:createAndOpen', { inSidePanel: true });
      }
      const widget = chat.current,
        model = widget?.model;
      if (!widget || !model) throw Error('no current chat');
      await model.ready;
      const input = model.input;
      if (!input || typeof input.value !== 'string') throw Error('no chat input');
      // Use the model for the draft and focus. Only adjust the caret on its own textarea.
      function field() {
        const box = [...widget!.node.querySelectorAll<HTMLElement>('.jp-chat-input-container')].find(
          (n) => n.dataset.inputId === String(input.id)
        );
        return box?.querySelector<HTMLTextAreaElement>('textarea:not([aria-hidden="true"])');
      }
      for (let i = 0; i < 90 && !field(); i++) await frameTick();
      if (widget !== chat.current || !field() || !chat.isVisible) throw Error('chat not ready');
      const draft = input.value.startsWith(block) ? input.value : block + input.value;
      if (origin) {
        const items = origins.get(model) || [];
        items.unshift({ ...origin, owner: new WeakRef(origin.owner), cell: new WeakRef(origin.cell) });
        origins.set(model, items.slice(0, 32));
      }
      input.value = draft;
      input.focus();
      for (let i = 0; i < 20; i++) {
        await frameTick();
        if (chat.current !== widget || input.value !== draft) return;
        const area = field();
        if (area && area.value === draft) {
          area.focus({ preventScroll: true });
          area.setSelectionRange(draft.length, draft.length);
          area.scrollTop = area.scrollHeight;
          const name = widget.node.querySelector('.jp-jai-personaControls-persona')?.textContent?.trim();
          if (name && !/codex/i.test(name)) say('已添加引用，请在左侧选择 Codex，补充问题后发送。');
          else say('已引用到左侧草稿，补充问题后再发送。');
          return;
        }
      }
      say('引用已放入聊天草稿，请打开左侧聊天查看。');
    } catch {
      say('未能打开聊天。请先在左侧 Jupyter Chat 新建或选择对话，再引用。');
    } finally {
      preparingQuote = false;
    }
  }
  function chatPanel() {
    return [...app.shell.widgets('left')].find((w) => w.id === 'JupyterlabChat:sidepanel') as
      ChatPanel | undefined;
  }
  function followAnswer(answer: Reply) {
    close();
    window.getSelection()?.removeAllRanges();
    sendDraft(withQuote('', String(answer.author || '聊天') + ' · 对话摘录', 0, answer.text));
  }
  async function showMessage(item: Reply) {
    const chat = chatPanel();
    if (!chat || !item.message) {
      say('找不到原对话，摘录仍保留在这里。');
      return;
    }
    try {
      app.shell.activateById(chat.id);
      if (chat.current?.model.name !== item.chat) {
        if (!chatPath(item.chat)) throw Error();
        await app.commands.execute('jupyterlab-chat:open', { filepath: item.chat, inSidePanel: true });
      }
      const widget = chat.current;
      if (!widget) throw Error();
      await widget.model.ready;
      for (let k = 0; k < 45; k++) {
        await tick();
        if (chat.current !== widget) return;
        const index = widget.model.messages.findIndex((m) => (m.content || m).id === item.message);
        if (index < 0) continue;
        const row = widget.node.querySelector('.jp-chat-message-container[data-index="' + index + '"]');
        if (!row) continue;
        row.scrollIntoView({ block: 'center' });
        row.animate([{ backgroundColor: '#23bd9940' }, { backgroundColor: 'transparent' }], {
          duration: 1600
        });
        return;
      }
    } catch {}
    say('原对话已移动或消息不可用，摘录仍保留在这里。');
  }
  function saveAnswer(answer: Answer, origin: Origin | null, rect: DOMRect) {
    if (!writable()) {
      say('请先打开可写的笔记或 PDF 阅读批注');
      return;
    }
    const owner = active();
    if (!owner) return;
    const source = origin?.owner?.deref() === owner ? origin.cell.deref() : null;
    const snap = origin?.snap;
    const canLink = source && snap && cells().some((w) => w.model === source);
    const match =
      canLink &&
      annotations.entries.find(
        (e) => e.cell === source && e.note.start === snap.start && e.note.quote === snap.quote
      );
    const select = el('select', 'rn-search');
    select.setAttribute('aria-label', '选择关联的原文');
    function option(id: string, label: string) {
      const o = el('option', '', label);
      o.value = id;
      select.append(o);
    }
    if (canLink && !match) option('new', '原提问 · ' + snap.quote.slice(0, 48));
    for (const e of annotations.entries)
      option('note:' + e.key, '第 ' + (e.i + 1) + ' ' + unit() + ' · ' + e.note.quote.slice(0, 50));
    if (!select.length) {
      say('请先在原文添加一条批注，再关联回答');
      return;
    }
    if (match) select.value = 'note:' + match.key;
    else if (!canLink && annotations.find(selection())) select.value = 'note:' + selection();
    compose();
    pop.classList.add('rn-compose');
    const row = el('div', 'rn-row');
    row.append(
      btn('取消', '取消', close),
      btn(
        '保存摘录',
        '确认保存摘录',
        () => {
          if (active() !== owner) return;
          let e = annotations.find(select.value.slice(5));
          if (select.value === 'new' && canLink) {
            create({ cell: source, snap }, 'gold');
            e = annotations.entries.find(
              (x) => x.cell === source && x.note.start === snap.start && x.note.quote === snap.quote
            );
          }
          if (!e) {
            say('原批注已变化，请重新选择');
            return;
          }
          if (
            !e.note.replies.some(
              (r) =>
                r.mode === 'citation' &&
                r.message === answer.message &&
                r.chat === answer.chat &&
                r.text === answer.text
            )
          ) {
            if (!update(e.cell, e.note.id, (n) => ({ ...n, replies: [...n.replies, answer] }))) return;
          }
          close();
          window.getSelection()?.removeAllRanges();
          open(e.key);
          say('已关联到第 ' + (e.i + 1) + ' ' + unit());
        },
        'rn-primary'
      )
    );
    pop.replaceChildren(
      el('strong', '', '关联原文 · ' + owner.context.path.split('/').pop()),
      select,
      el('div', 'rn-excerpt', answer.text),
      row
    );
    position(pop, rect);
  }
  function insertAnswer(answer: Answer, rect: DOMRect) {
    const targets = [...app.shell.widgets('main')]
      .filter((w): w is NotebookPanel => tracker.has(w as NotebookPanel))
      .filter((w) => !w.isDisposed && w.context.contentsModel?.writable !== false);
    if (!targets.length) {
      say('请先打开一本可写的 Notebook，再插入摘录。');
      return;
    }
    const select = el('select', 'rn-search');
    select.setAttribute('aria-label', '选择目标笔记本');
    for (const w of targets) {
      const o = el('option', '', w.context.path);
      select.append(o);
      if ((w as Widget) === active()) o.selected = true;
    }
    const row = el('div', 'rn-row');
    row.append(
      btn('取消', '取消', close),
      btn(
        '插入 Markdown',
        '在目标笔记本当前单元格下方插入',
        () => {
          const target = targets[select.selectedIndex];
          if (!target || target.isDisposed || target.context.model.readOnly) {
            say('目标笔记不可写');
            return;
          }
          const i = target.content.activeCellIndex + 1;
          target.context.model.sharedModel.insertCell(i, {
            cell_type: 'markdown',
            source: asMarkdown(answer),
            metadata: {}
          });
          close();
          app.shell.activateById(target.id);
          target.content.activeCellIndex = i;
          if (active() === (target as Widget)) pinReading(i);
          reveal(target.content as unknown as ReaderContent, i, 'center').catch(() => {});
          say('已在第 ' + (i + 1) + ' 格插入摘录，请保存笔记本');
        },
        'rn-primary'
      )
    );
    compose();
    pop.classList.add('rn-compose');
    pop.replaceChildren(
      el('strong', '', '插入当前单元格下方'),
      select,
      el('div', 'rn-excerpt', answer.text),
      row
    );
    position(pop, rect);
  }
  function answerToolbar() {
    const s = window.getSelection(),
      widget = chatPanel()?.current;
    if (!widget || !s?.rangeCount || s.isCollapsed || isComposing()) return;
    const range = s.getRangeAt(0),
      start = range.startContainer;
    const box = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(
      '.jp-chat-message-container'
    );
    if (!box || !widget.node.contains(box) || !box.contains(range.endContainer)) return;
    const model = widget.model,
      index = Number(box.dataset.index),
      text = s.toString().trim();
    if (text.length > 8000) {
      say('请将引用缩短到 8000 字以内');
      return;
    }
    const answer = answerAt(model, index, text);
    if (!answer) return;
    const origin = originFor(model.messages, index, {
      username: model.user?.username,
      items: origins.get(model) || []
    });
    const rect = range.getBoundingClientRect();
    tip.hidden = true;
    pop.className = 'rn rn-pop';
    pop.replaceChildren(
      btn('保存到批注', '将回答关联到原文', () => saveAnswer(answer, origin, rect), 'rn-primary'),
      btn('插入笔记', '插入 Markdown 单元格', () => insertAnswer(answer, rect)),
      btn('引用追问', '将回答引用到聊天草稿', () => followAnswer(answer))
    );
    position(pop, rect);
  }
  return { quoteInChat, showMessage, followAnswer, answerToolbar };
}
