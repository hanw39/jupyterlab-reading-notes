import { anchor, resolve } from '../../src/features/annotations/anchor.ts';
import assert from 'node:assert/strict';
const a = anchor('甲词元，乙词元。', 5, 7);
assert.equal(resolve('甲词元，乙词元。', a), 5);
assert.equal(resolve('开头甲词元，乙词元。', a), 7);
assert.equal(resolve('段落已删', a), -1);
assert.equal(resolve('☀️🪴测试', anchor('测试', 0, 2)), 4);
assert.equal(resolve('x咦x咦', anchor('咦', 0, 1)), -1);
console.log('anchor tests passed');
import { withQuote } from '../../src/integrations/codex/quote.ts';
const q = withQuote('', '例子.ipynb', 2, '甲\r\n乙');
assert.equal(q, '> 例子.ipynb · 第 2 格\n> 甲\n> 乙\n\n');
assert.equal(withQuote(q + '原来的问题', '例子.ipynb', 2, '甲\n乙'), q + '原来的问题');
assert.equal(withQuote('草稿\n下一行', '例子.ipynb', 2, '甲\n乙'), q + '草稿\n下一行');
assert.ok(
  withQuote(q, '例子.ipynb', 3, 'x = "```"\n  print(x)', true).includes(
    '> ````\n> x = "```"\n>   print(x)\n> ````\n\n' + q
  )
);
console.log('quote tests passed');
import { headings, chapters, locate, readingPoint, distance } from '../../src/features/reading/tracking.ts';
const mock = (id, source, type = 'markdown') => ({ id, type, sharedModel: { getSource: () => source } });
const cs = [
  mock('intro', '前言'),
  mock('1', '# 标题'),
  mock('2', '## 小节\n~~~\n# 示例\n~~~'),
  mock('3', '# 代码注释', 'code'),
  mock('4', '下一章\n=====')
];
assert.deepEqual(
  chapters(cs).map((t) => t.path),
  ['开篇', '标题', '标题 › 小节', '标题 › 小节', '下一章']
);
assert.deepEqual(headings('    # 注释\n```python\n## no\n```\n## **BPE** ##'), [{ depth: 2, text: 'BPE' }]);
const mark = { cellId: '2', index: 2, fraction: 0.65 };
assert.equal(locate([mock('start', ''), ...cs], mark).index, 3);
assert.equal(locate(cs.slice(0, 2), mark).index, 1);
assert.equal(locate([], mark), null);
assert.equal(locate(cs, { index: 2 }), null);
assert.equal(locate(cs, { ...mark, fraction: 1.6 }).fraction, 1);
assert.equal(
  readingPoint({ top: 10, height: 100 }, { scrollTop: 10, clientHeight: 100, scrollHeight: 300 }),
  42
);
assert.equal(distance({ top: 22, bottom: 75 }, 42), 0);
console.log('tracking tests passed');
import { answerAt, asMarkdown, chatPath, originFor } from '../../src/integrations/codex/answers.ts';
import { fingerprint } from '../../src/infrastructure/repositories/migration.ts';
import { backupPages } from '../../src/readers/pdf/pages.ts';
const turns = [
  { content: { sender: { username: 'reader' }, body: '> 原文\n\n补充问题' } },
  { content: { sender: { username: 'bot', name: 'Codex' }, id: 'm2', body: 'text' } }
];
const answer = answerAt({ messages: turns, user: { username: 'reader' }, name: 'sample.chat' }, 1, 'text');
assert.equal(answer.author, 'Codex');
assert.equal(answer.message, 'm2');
assert.equal(answerAt({ messages: turns }, 2, 'none'), null);
assert.equal(originFor(turns, 1, { username: 'reader', items: [{ block: '> 原文' }] }).block, '> 原文');
assert.equal(originFor(turns, 1, { username: 'reader', items: [{ block: '> 其他' }] }), null);
assert.ok(asMarkdown({ ...answer, text: '<img src="a">\n![x](a)' }).includes('\\<img'));
assert.ok(chatPath('dir/test.chat'));
assert.ok(!chatPath('../test.chat'));
assert.equal(
  withQuote('question', 'demo.pdf', 4, '词元', false, '页'),
  '> demo.pdf · 第 4 页\n> 词元\n\nquestion'
);
const bytes = new TextEncoder().encode('example');
const hash = await fingerprint(bytes);
assert.equal(hash, await fingerprint(bytes.slice()));
assert.notEqual(hash, await fingerprint(bytes.slice(1)));
const note = { id: 'a', body: '', color: 'mint', replies: [answer], ...anchor('quote', 0, 5) };
const data = { version: 1, hash, pages: [[0, [note]]] };
assert.deepEqual(backupPages(data, hash, 3).get(0), [note]);
assert.throws(() => backupPages(data, 'wrong', 3));
assert.throws(() => backupPages(data, hash, 0));
assert.throws(() => backupPages({ ...data, pages: [[0, [note, note]]] }, hash, 1));
console.log('answer, PDF identity and backup tests passed');
import { sqliteStore } from '../../src/readers/pdf/open.ts';
const snapshots = [];
const db = sqliteStore(
  async (_, body) => {
    snapshots.push(body);
    return { revision: body.pages ? body.revision + 1 : 97 };
  },
  hash,
  { pages: [], revision: 0 }
);
const pageMap = new Map([[0, [note]]]);
const first = db.save(pageMap);
pageMap.clear();
await Promise.all([first, db.save(null, { index: 0 }), db.save(pageMap)]);
assert.equal(snapshots[0].pages[0][1][0].id, 'a');
assert.equal(snapshots[2].revision, 1);
assert.deepEqual(snapshots[2].pages, []);
console.log('SQLite client queue tests passed');

import { parseHTML } from 'linkedom';
import { markdown, webLink } from '../../src/ui/markdown.ts';
globalThis.document = parseHTML('<html><body></body></html>').document;
try {
  const src = [
    '## 要点',
    '**重点** 和 *斜体*，`stride`',
    '下一行',
    '',
    '- [x] 复习',
    '- 例子',
    '',
    '> 引用',
    '',
    '```py',
    '    if a < b:',
    '        print("x")',
    '```',
    '',
    '|编号|参数|',
    '|---|---|',
    '|1|长度|'
  ].join('\n');
  for (const style of ['rn-excerpt', 'rn-copy']) {
    const md = markdown(src, style);
    assert.ok(md.classList.contains(style));
    for (const tag of [
      'h2',
      'strong',
      'em',
      'p code',
      'br',
      'ul li',
      'blockquote p',
      'pre code',
      'table td'
    ]) {
      assert.ok(md.querySelector(tag), tag);
    }
    assert.equal(md.querySelector('pre code').textContent, '    if a < b:\n        print("x")');
    assert.equal(md.querySelector('strong').textContent, '重点');
  }
  const links = markdown(
    '[文档](https://example.org) [忽略](javascript:alert(1)) ![图](https://example.org/file.png)\n\n<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>'
  );
  assert.equal(links.querySelectorAll('a').length, 1);
  assert.equal(links.querySelector('a').href, 'https://example.org/');
  assert.equal(links.querySelector('a').rel, 'noopener noreferrer');
  assert.equal(links.querySelector('img,script,iframe,[onerror]'), null);
  assert.ok(links.textContent.includes('<script>'));
  for (const url of [
    'javascript:alert(1)',
    'data:text/html,test',
    '//example.org',
    'file:///tmp/test',
    'https://'
  ])
    assert.equal(webLink(url), null);
  assert.equal(markdown('普通评论\n下一行').querySelectorAll('br').length, 1);
} finally {
  delete globalThis.document;
}
console.log('Markdown rendering and untrusted input tests passed');
import { localVoice, excerpt } from '../../src/features/dictionary/voice.ts';
const voiceList = [
  { lang: 'en-US', localService: false },
  { lang: 'en_GB', localService: true, name: 'Daniel' }
];
assert.equal(localVoice(voiceList, 'en-US'), undefined);
assert.equal(localVoice(voiceList, 'en-GB').name, 'Daniel');
assert.equal(excerpt('Hi. Read this word. Next.', 14, 18), 'Read this word.');
console.log('offline voice selection and excerpt tests passed');
import { waitForVoice } from '../../src/features/dictionary/voice.ts';
const synth = new EventTarget();
let voices = [];
synth.getVoices = () => voices;
const pendingVoice = waitForVoice(synth, 'en-US');
voices = [
  { lang: 'en-US', name: 'Online', localService: false },
  { lang: 'en-US', name: 'Microsoft David', localService: true }
];
synth.dispatchEvent(new Event('voiceschanged'));
assert.equal((await pendingVoice).name, 'Microsoft David');
assert.equal(await waitForVoice(undefined, 'en-GB'), undefined);
console.log('asynchronously loaded local voices passed');
