import type { Token, Tokens } from 'marked';
import { marked } from 'marked';

// Notes can come from someone else's notebook or PDF backup. Only create known
// elements, never insert parser-generated HTML or request embedded resources.
export function webLink(value: string) {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    return new URL(value).href;
  } catch {
    return null;
  }
}

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  parent.append(node);
  return node;
}

function appendTokens(parent: HTMLElement, tokens: Token[]) {
  for (const t of tokens) {
    switch (t.type) {
      case 'space':
      case 'def':
        break;
      case 'text':
        if (t.tokens) appendTokens(parent, t.tokens ?? []);
        else parent.append(t.text);
        break;
      case 'paragraph':
        appendTokens(add(parent, 'p'), t.tokens ?? []);
        break;
      case 'heading':
        appendTokens(add(parent, ('h' + t.depth) as 'h1'), t.tokens ?? []);
        break;
      case 'blockquote':
      case 'strong':
      case 'em':
      case 'del':
        appendTokens(add(parent, t.type), t.tokens ?? []);
        break;
      case 'br':
      case 'hr':
        add(parent, t.type);
        break;
      case 'code':
        add(add(parent, 'pre'), 'code').textContent = t.text;
        break;
      case 'codespan':
        add(parent, 'code').textContent = t.text;
        break;
      case 'list': {
        const list = add(parent, t.ordered ? 'ol' : 'ul');
        if (t.ordered) (list as HTMLOListElement).start = Number(t.start);
        for (const item of t.items) appendTokens(add(list, 'li'), item.tokens);
        break;
      }
      case 'checkbox':
        parent.append(t.checked ? '☑ ' : '☐ ');
        break;
      case 'table': {
        const table = add(add(parent, 'div'), 'table');
        table.parentElement!.className = 'rn-table';
        function row(group: HTMLElement, cells: Tokens.TableCell[], tag: 'td' | 'th') {
          const tr = add(group, 'tr');
          for (const cell of cells) {
            const td = add(tr, tag);
            if (cell.align) td.style.textAlign = cell.align;
            appendTokens(td, cell.tokens);
          }
        }
        row(add(table, 'thead'), t.header, 'th');
        const body = add(table, 'tbody');
        for (const cells of t.rows) row(body, cells, 'td');
        break;
      }
      case 'link': {
        const href = webLink(t.href);
        if (!href) {
          appendTokens(parent, t.tokens ?? []);
          break;
        }
        const link = add(parent, 'a');
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = t.title || href;
        appendTokens(link, t.tokens ?? []);
        break;
      }
      case 'image':
        parent.append(t.text || '图片');
        break;
      default:
        parent.append('text' in t ? t.text : t.raw);
    }
  }
}

export function markdown(source: unknown, style = 'rn-copy') {
  const node = document.createElement('div');
  node.className = style;
  const text = String(source ?? '');
  try {
    appendTokens(node, marked.lexer(text, { gfm: true, breaks: true }));
    if (node.hasChildNodes()) node.classList.add('rn-md');
    else node.textContent = text;
  } catch {
    node.textContent = text;
  }
  return node;
}
