export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cl = '', text = '') => {
  const a = document.createElement(tag);
  a.className = cl;
  a.textContent = text;
  return a;
};
export function btn(label: string, title: string, fn: (event: MouseEvent) => void, cl = '') {
  const b = el('button', cl, label);
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    fn(e);
  };
  return b;
}

export interface Controls {
  el: typeof el;
  btn: typeof btn;
}
export interface Popup extends Controls {
  pop: HTMLElement;
  position: (node: HTMLElement, rect: DOMRect) => void;
  close: () => void;
  say: (message: string) => void;
}
