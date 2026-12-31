import type { Popup } from '../../ui/dom.ts';
import type { VocabularyRepository, Source, Lookup, Word } from './model.ts';
interface PanelOptions extends Popup {
  repository: VocabularyRepository;
  panel: HTMLElement;
  head: HTMLElement;
  list: HTMLElement;
  footer: HTMLElement;
  top: HTMLElement;
  count: HTMLElement;
  activate: () => void;
  jump: (source: Source) => void;
}
import { waitForVoice } from '../dictionary/voice.ts';
export function createVocabulary({
  el,
  btn,
  repository,
  panel,
  head,
  list,
  footer,
  top,
  count,
  pop,
  position,
  close,
  say,
  activate,
  jump
}: PanelOptions) {
  const root = el('div', 'rn-book'),
    bar = el('div', 'rn-head'),
    search = el('input', 'rn-search');
  const items = el('div', 'rn-list rn-words'),
    filters = el('div', 'rn-filters'),
    badge = el('span', 'rn-count');
  const notesTab = btn('阅读批注', '阅读批注', () => show(false), 'rn-active');
  const wordsTab = btn('生词本', '生词本', () => show(true));
  notesTab.append(count);
  wordsTab.append(badge);
  top.replaceChildren(notesTab, wordsTab);
  panel.prepend(top);
  search.type = 'search';
  search.placeholder = '搜索单词或释义';
  search.maxLength = 128;
  search.setAttribute('aria-label', search.placeholder);
  bar.append(search, filters);
  root.append(bar, items, el('div', 'rn-footer', '本机生词本 · SQLite'));
  panel.append(root);
  root.hidden = true;
  let review = false,
    offset = 0,
    seq = 0,
    timer: number | undefined;

  function show(words: boolean) {
    root.hidden = !words;
    head.hidden = list.hidden = footer.hidden = words;
    for (const tab of [notesTab, wordsTab]) {
      const active = (tab === wordsTab) === words;
      tab.classList.toggle('rn-active', active);
      tab.setAttribute('aria-pressed', String(active));
    }
    if (words) refresh();
  }

  function problem(e: unknown) {
    return (e as { status?: number })?.status === 404
      ? '请重启升级后的 JupyterLab 服务以启用查词。'
      : '无法连接本机生词本，请检查 Jupyter 服务。';
  }

  let playback: HTMLAudioElement | undefined,
    utteranceId = 0;
  async function speak(word: string, lang: string) {
    const id = ++utteranceId;
    playback?.pause();
    const fallback = async () => {
      try {
        const { audio } = await repository.pronounce(word, lang);
        if (id !== utteranceId) return;
        if (!audio) throw Error();
        playback = new Audio('data:audio/wav;base64,' + audio);
        await playback.play();
      } catch {
        if (id === utteranceId)
          say('请在系统中添加' + (lang === 'en-GB' ? '英式' : '美式') + '英语语音，并允许浏览器播放声音。');
      }
    };
    const synth = window.speechSynthesis;
    const voice = await waitForVoice(synth, lang);
    if (id !== utteranceId) return;
    if (!voice) return fallback();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = lang;
    utterance.voice = voice;
    utterance.rate = 0.9;
    utterance.onerror = (e) => {
      if (id === utteranceId && !['canceled', 'interrupted'].includes(e.error)) fallback();
    };
    synth.speak(utterance);
  }

  function definition(entry: Word, compact = false) {
    const { word, phonetic, meaning, lemma, hits } = entry;
    const body = el('div', 'rn-definition'),
      title = el('div', 'rn-word-title'),
      audio = el('div', 'rn-pronounce');
    title.append(
      el('strong', '', word),
      el('span', 'rn-hint', (compact ? '' : '✓ 已收录 · ') + hits + ' 次')
    );
    if (phonetic) audio.append(el('span', '', '/' + phonetic + '/'));
    for (const [label, lang] of [
      ['英音', 'en-GB'],
      ['美音', 'en-US']
    ]) {
      const play = btn(label, '播放' + label, () => speak(word, lang), 'rn-speak');
      play.prepend(el('span', '', '🔊 '));
      audio.append(play);
    }
    body.append(title, audio, el('div', 'rn-meaning', meaning));
    if (lemma && lemma !== word) body.append(el('div', 'rn-hint', '原形 · ' + lemma));
    return body;
  }

  function star(entry: Word) {
    const toggle = btn(
      '',
      '加入复习',
      async () => {
        toggle.disabled = true;
        const next = !entry.review;
        try {
          await repository.review(entry.word, next);
          entry.review = next;
          paint();
          if (!root.hidden) refresh(true);
        } catch (e) {
          say(problem(e));
        } finally {
          toggle.disabled = false;
        }
      },
      'rn-link'
    );
    function paint() {
      toggle.textContent = entry.review ? '★ 已加入复习' : '☆ 加入复习';
      toggle.title = entry.review ? '移出复习' : '加入复习';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-pressed', String(!!entry.review));
    }
    paint();
    return toggle;
  }

  function card(entry: Word) {
    const box = el('article', 'rn-card rn-word'),
      actions = el('div', 'rn-actions');
    box.append(definition(entry, true));
    const sources = el('div', 'rn-sources');
    for (const [i, s] of entry.sources.entries()) {
      const go = btn('', s.path, () => jump(s), 'rn-source');
      go.append(
        el(
          'span',
          '',
          s.path.split('/').pop() + ' · 第 ' + (s.index + 1) + (s.kind === 'pdf' ? ' 页' : ' 格')
        ),
        el('div', '', s.context || s.quote)
      );
      if (i === 0) box.append(go);
      else sources.append(go);
    }
    if (entry.sources.length > 1) {
      const details = el('details');
      details.append(el('summary', '', '其他来源 · ' + (entry.sources.length - 1)), sources);
      box.append(details);
    }
    const remove = btn('移除', '从生词本移除', () => {
      const confirm = btn(
        '确认移除',
        '确认移除',
        async () => {
          confirm.disabled = true;
          try {
            await repository.remove(entry.word);
            if (items.querySelectorAll('.rn-word').length === 1) offset = Math.max(0, offset - 40);
            refresh(true);
          } catch (e) {
            say(problem(e));
            confirm.disabled = false;
          }
        },
        'rn-danger'
      );
      actions.replaceChildren(
        btn('取消', '取消', () => actions.replaceChildren(star(entry), remove)),
        confirm
      );
    });
    actions.append(star(entry), remove);
    box.append(actions);
    return box;
  }

  async function refresh(keep = false) {
    const id = ++seq;
    window.speechSynthesis?.getVoices();
    filters.replaceChildren(
      ...['全部', '待复习'].map((label, i) =>
        btn(
          label,
          label,
          () => {
            review = !!i;
            offset = 0;
            refresh();
          },
          review === !!i ? 'rn-active' : ''
        )
      )
    );
    try {
      const data = await repository.list(search.value, review, offset);
      if (seq !== id) return;
      badge.textContent = String(data.total);
      const content = document.createDocumentFragment();
      if (offset)
        content.append(
          btn('↑ 上一组', '上一组单词', () => {
            offset -= 40;
            refresh();
          })
        );
      for (const entry of data.entries) content.append(card(entry));
      if (!data.entries.length)
        content.append(
          el(
            'div',
            'rn-zero',
            data.total ? '暂无匹配的单词' : '在 Notebook 或 PDF 中选中英文，点击「查词」即可自动收录。'
          )
        );
      if (offset + 40 < data.count)
        content.append(
          btn('下一组 ↓', '下一组单词', () => {
            offset += 40;
            refresh();
          })
        );
      const scroll = items.scrollTop;
      items.replaceChildren(content);
      items.scrollTop = keep ? scroll : 0;
    } catch (e) {
      if (seq === id) items.replaceChildren(el('div', 'rn-zero', problem(e)));
    }
  }
  search.oninput = () => {
    clearTimeout(timer);
    offset = 0;
    timer = setTimeout(refresh, 150);
  };

  async function installPrompt(
    popup: HTMLElement,
    rect: DOMRect,
    resume: () => Promise<void>,
    start = false
  ): Promise<void> {
    const active = () => pop.contains(popup);
    const info = el('div', 'rn-install-info');
    const row = el('div', 'rn-actions');
    info.setAttribute('role', 'status');
    popup.replaceChildren(el('strong', 'rn-install-title', '安装离线英汉词典'), info, row);
    function offer(message: string, again: boolean) {
      info.replaceChildren(el('div', '', message));
      row.replaceChildren(
        btn('稍后安装', '稍后安装', close),
        btn(
          again ? '重试' : '下载并安装',
          '下载并安装',
          () => installPrompt(popup, rect, resume, true),
          'rn-primary'
        )
      );
      position(pop, rect);
    }
    const status = el('div', '', start ? '准备下载…' : '正在检查词库…');
    const progress = el('progress', 'rn-download-progress');
    progress.max = 100;
    progress.setAttribute('aria-label', '词库安装进度');
    info.append(status, progress, el('div', 'rn-hint', '关闭悬窗后，已开始的安装会在后台继续。'));
    row.append(btn('关闭', '关闭安装进度', close));
    position(pop, rect);
    try {
      let state = await repository.dictionary(start);
      while (active()) {
        if (state.phase === 'ready') return resume();
        if (state.phase === 'idle') {
          offer(
            'ECDICT · 约 77 万词条。首次从 GitHub 下载约 63 MB，安装后占用约 47 MB。查词可离线使用。',
            false
          );
          return;
        }
        if (state.phase === 'failed') {
          const reasons = {
            network: '下载失败，请检查连接 GitHub 的网络。',
            integrity: '文件不完整或校验失败，未安装。',
            storage: '无法写入词库，请检查磁盘空间和目录权限。'
          };
          offer(reasons[state.error] || '安装失败，请重试或按说明手动导入词库。', true);
          return;
        }
        if (state.phase === 'indexing') {
          status.textContent = '校验通过，正在建立词库索引…';
          progress.removeAttribute('value');
        } else {
          status.textContent = '正在下载 ECDICT · ' + state.percent + '%';
          progress.value = state.percent;
        }
        await new Promise((resolve) => setTimeout(resolve, 850));
        if (!active()) return;
        state = await repository.dictionary();
      }
    } catch (e) {
      if (active()) offer(problem(e), true);
    }
  }

  async function lookup(source: Source, rect: DOMRect, ask: () => void): Promise<void> {
    const popup = el('div', 'rn-dictionary');
    const dismiss = btn('×', '关闭词典', close, 'rn-dismiss');
    pop.className = 'rn rn-pop rn-dict-pop';
    pop.replaceChildren(popup, dismiss);
    popup.append(el('div', 'rn-hint', '正在查词…'));
    position(pop, rect);
    window.speechSynthesis?.getVoices();
    const errors: Record<string, string> = {
      invalid: '请选中一个英文单词或短语。',
      missing: '本地词典未收录该词，可用「问 Codex」继续提问。'
    };
    let result: Lookup;
    try {
      result = source.quote.length > 128 ? { error: 'invalid' } : await repository.lookup(source);
    } catch (e) {
      result = { message: problem(e) };
    }
    if (result.entry) {
      badge.textContent = String(result.total);
      if (!root.hidden) refresh();
    }
    if (!pop.contains(popup)) return;
    if (result.error === 'dictionary') {
      return installPrompt(popup, rect, () => lookup(source, rect, ask));
    }
    const row = el('div', 'rn-actions');
    if (result.entry) {
      popup.replaceChildren(definition(result.entry));
      row.append(
        star(result.entry),
        btn(
          '查看生词本 →',
          '查看生词本',
          () => {
            close();
            search.value = '';
            review = false;
            offset = 0;
            show(true);
            activate();
          },
          'rn-link'
        )
      );
    } else {
      popup.replaceChildren(
        el('div', 'rn-lookup-error', result.message || errors[result.error ?? ''] || '未查到释义。')
      );
      row.append(btn('问 Codex', '引用选文到左侧 Codex', ask, 'rn-link'));
    }
    popup.append(row);
    position(pop, rect);
  }
  show(false);
  return { lookup, notes: () => show(false) };
}
