// Run against the installed wheel. Only generated documents and a fresh SQLite
// directory are used. Jupyter generates a temporary sign-in token at startup.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

function samplePDF() {
  const text = 'BT /F1 18 Tf 50 720 Td (Reading notes sample text) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + text.length + ' >>\nstream\n' + text + '\nendstream'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((obj, i) => {
    const row = String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
    return row;
  });
  return (
    pdf +
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    pdf.length +
    '\n%%EOF\n'
  );
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-notes-test-'));
const dir = (name) => path.join(root, name);
for (const name of ['docs', 'config', 'runtime', 'data', 'ws', 'settings']) fs.mkdirSync(dir(name));
fs.writeFileSync(dir('docs/test.pdf'), samplePDF());
const annotation = {
  id: 'copy',
  body: 'sample',
  quote: 'Text',
  left: '',
  right: '',
  start: 0,
  color: 'mint',
  replies: []
};
fs.writeFileSync(
  dir('docs/copy.ipynb'),
  JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: ['first', 'second'].map((id) => ({
      id,
      cell_type: 'markdown',
      source: ['Text'],
      metadata: { reading_notes_v1: [annotation] }
    }))
  })
);
const lab = spawn(
  'jupyter-lab',
  [
    '--no-browser',
    '--ServerApp.ip=127.0.0.1',
    '--ServerApp.port=18977',
    '--ServerApp.port_retries=30',
    '--LabApp.workspaces_dir=' + dir('ws'),
    '--LabApp.user_settings_dir=' + dir('settings'),
    '--ServerApp.root_dir=' + dir('docs')
  ],
  {
    cwd: root,
    stdio: 'ignore',
    env: {
      ...process.env,
      JUPYTER_DATA_DIR: dir('data'),
      JUPYTER_CONFIG_DIR: dir('config'),
      JUPYTER_RUNTIME_DIR: dir('runtime')
    }
  }
);
let browser;
try {
  const info = dir('runtime/jpserver-' + lab.pid + '.json');
  for (let i = 0; i < 200 && !fs.existsSync(info) && lab.exitCode === null; i++) await sleep(150);
  assert.ok(fs.existsSync(info), 'Is jupyter-lab installed and available?');
  const { url, token } = JSON.parse(fs.readFileSync(info));
  const entry = JSON.parse(fs.readFileSync('dist/package.json')).jupyterlab._build.load;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  async function open(name, doc = 'test.pdf') {
    const p = await browser.newPage({ viewport: { width: 1400, height: 980 } });
    p.setDefaultTimeout(18000);
    await p.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
    const response = await p.goto(url + 'lab/workspaces/' + name + '/tree/' + doc + '?token=' + token);
    assert.ok((await response.text()).includes(entry), 'The installed wheel does not match the build');
    if (doc.endsWith('.pdf')) {
      await p.locator('.rn-pdftext span').first().waitFor();
      await p.locator('.rn-pdfbar [role=status]').filter({ hasText: '本机 SQLite' }).waitFor();
      await p.locator('.rn-pdfbar button').first().click();
    }
    return p;
  }
  async function edit(p, text, expected = 200) {
    await p.locator('.rn-card button[title="编辑文字"]').first().click();
    await commit(p, text, expected);
  }
  async function commit(p, text, expected) {
    await p.locator('.rn-area:visible').fill(text);
    const result = p.waitForResponse(
      (r) =>
        r.request().method() === 'PUT' &&
        r.url().includes('api/reading-notes/v1/') &&
        r.request().postDataJSON()?.pages
    );
    await p.locator('.rn-editor-actions .rn-primary:visible').click();
    assert.equal((await result).status(), expected);
  }
  const a = await open('first');
  await a
    .locator('.rn-pdftext span')
    .first()
    .evaluate((el) => {
      const range = new Range();
      range.selectNodeContents(el);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      el.dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true }));
    });
  await a.locator('.rn-pop button[title="添加评论"]').click();
  await commit(a, 'initial', 200);
  const b = await open('second');
  await b.locator('.rn-copy').filter({ hasText: 'initial' }).waitFor();
  const exported = b.waitForEvent('download');
  await b.getByRole('button', { name: '导出 PDF 批注与进度' }).click();
  const backup = await (await exported).path();
  await edit(a, 'first change');
  await edit(b, 'second change', 409);
  const resolve = b.getByRole('button', { name: '处理冲突' });
  await resolve.click();
  const modal = b.locator('dialog.rn-conflicts');
  await modal.waitFor();
  assert.match(await modal.innerText(), /first change/);
  assert.match(await modal.innerText(), /second change/);
  await modal.getByText('取消').click();
  await resolve.click();
  await modal.getByText('合并并保存').click();
  await b.locator('.rn-card').nth(1).waitFor();
  const reopened = await open('third');
  await reopened.locator('.rn-card').nth(1).waitFor();
  const bodies = await reopened.locator('.rn-copy').allTextContents();
  assert.deepEqual(bodies.map((s) => s.trim()).sort(), ['first change', 'second change']);
  console.log('PDF conflict, cancel, keep both and reopen passed');
  await reopened.locator('.rn-pdfbar input[type=file]').setInputFiles(backup);
  const imported = reopened.locator('dialog.rn-conflicts');
  await imported.locator('select').selectOption('right');
  await imported.getByText('合并并保存').click();
  await reopened.locator('.rn-copy').filter({ hasText: 'initial' }).waitFor();
  assert.equal(await reopened.locator('.rn-card').count(), 2);
  console.log('Import from backup with same ID and explicit replacement passed');
  const nb = await open('copies', 'copy.ipynb');
  await nb.locator('.jp-Notebook .jp-RenderedMarkdown').first().waitFor();
  const skip = nb.locator('dialog button').filter({ hasText: 'No Kernel' });
  await skip.click({ timeout: 3500 }).catch(() => {});
  await nb
    .locator('.rn-pin')
    .first()
    .evaluate((b) => b.click());
  for (const i of [1, 0]) {
    await nb.locator('.rn-card .rn-quote').nth(i).click();
    await nb
      .locator('.jp-Notebook .jp-Cell')
      .nth(i)
      .locator('xpath=self::*[contains(@class,"jp-mod-active")]')
      .waitFor();
  }
  console.log('Notebook copied-cell navigation passed');
  const lookup = async () => {
    await nb
      .locator('.jp-Notebook .jp-RenderedMarkdown p')
      .first()
      .evaluate((el) => {
        const range = new Range();
        range.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        el.dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true }));
      });
    await nb.locator('.rn-pop button[title*="离线查词"]').click();
  };
  await lookup();
  await nb.locator('.rn-pop button[title="稍后安装"]').click();
  assert.equal(fs.existsSync(dir('data/reading-notes/dictionary.sqlite3')), false);
  fs.writeFileSync(dir('tiny.csv'), 'word,phonetic,translation,exchange\ntext,test,文本,\n');
  execFileSync('python', ['-m', 'jupyterlab_reading_notes.import_dictionary', dir('tiny.csv')], {
    cwd: root,
    env: { ...process.env, JUPYTER_DATA_DIR: dir('data'), JUPYTER_CONFIG_DIR: dir('config') }
  });
  await lookup();
  await nb.locator('.rn-dictionary .rn-meaning').filter({ hasText: '文本' }).waitFor();
  await nb.locator('.rn-dismiss').click();
  await nb.locator('#jl-reading-notes button').filter({ hasText: '生词本' }).first().click();
  await nb.locator('.rn-words .rn-meaning').filter({ hasText: '文本' }).waitFor();
  console.log('Dictionary prompt, offline import and vocabulary persistence passed');
} finally {
  await browser?.close();
  if (lab.exitCode === null) {
    const stopped = once(lab, 'exit');
    lab.kill('SIGTERM');
    await stopped;
  }
  fs.rmSync(root, { recursive: true, force: true });
}
