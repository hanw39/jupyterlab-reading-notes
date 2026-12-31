interface Message {
  content?: Message;
  id?: string;
  body?: string;
  deleted?: boolean;
  sender?: { username?: string; display_name?: string; name?: string };
}
export interface ChatModel {
  messages: Message[];
  user?: { username?: string };
  name: string;
  ready: Promise<void>;
  input: { id: string; value: string; focus(): void };
}
export type Answer = NonNullable<ReturnType<typeof answerAt>>;
// Keep the original message reference and a plain-text snapshot independently.
export function answerAt(model: ChatModel, index: number, text: string) {
  const m = model?.messages?.[index],
    row = m?.content ?? m;
  const sender = row?.sender,
    author = sender?.display_name || sender?.name || sender?.username || '聊天';
  if (!row || row.deleted || !text || !Number.isInteger(index)) return null;
  const self = !!model.user?.username && sender?.username === model.user.username;
  return {
    ai: !self,
    mode: 'citation',
    author: String(self ? '我' : author).slice(0, 120),
    text,
    chat: String(model.name || ''),
    message: String(row.id || m.id || '')
  };
}
export function asMarkdown(answer: Answer) {
  // Store pasted material as literal text. Markdown must not run embedded HTML or load images.
  const escape = (s: string) => s.replace(/[\\`*_{}[\]()<>#+!|~$&-]/g, '\\$&');
  const head = escape(answer.author.replace(/[\r\n]+/g, ' ')) + ' · 对话摘录';
  return (
    '> **' +
    head +
    '**\n>\n' +
    answer.text
      .split(/\r?\n/)
      .map((s) => '> ' + escape(s))
      .join('\n')
  );
}
export function chatPath(path: unknown) {
  return (
    typeof path === 'string' &&
    /\.chat$/i.test(path) &&
    !/(^\/|[:\\?#\x00-\x1f]|(?:^|\/)\.\.(?:\/|$))/.test(path)
  );
}
export function originFor<T extends { block: string }>(
  messages: Message[],
  index: number,
  origins: { username?: string; items: T[] }
) {
  // Only use a source whose quote occurs in the immediately preceding user turn.
  for (let i = index - 1; i >= 0; i--) {
    const row = messages[i].content ?? messages[i];
    if (row.deleted) continue;
    if (row.sender?.username !== origins.username) continue;
    return origins.items.find((o) => String(row.body || '').includes(o.block.trim())) || null;
  }
  return null;
}
