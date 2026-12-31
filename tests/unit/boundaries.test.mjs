import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('architecture checks keep business, UI and transport imports out of the merge algorithm', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'reading-notes-boundaries-'));
  try {
    const dir = join(cwd, 'src/core/merge');
    mkdirSync(dir, { recursive: true });
    const check = (source) => {
      writeFileSync(join(dir, 'sample.ts'), source);
      return spawnSync(process.execPath, [resolve('scripts/boundaries.cjs')], { cwd, encoding: 'utf8' });
    };
    assert.equal(check("import type {Entry} from './types.ts'").status, 0);
    for (const statement of [
      "import type {Note} from '../../features/annotations/model.ts'",
      "import('../../ui/dom.ts')",
      "export * from '../../infrastructure/http/client.ts'",
      "const {Widget}=require('@lumino/widgets')"
    ]) {
      const checkResult = check(statement);
      assert.notEqual(checkResult.status, 0);
      assert.match(checkResult.stderr, /Invalid dependency/);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
