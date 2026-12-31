import test from 'node:test';
import assert from 'node:assert/strict';
import { anchor } from '../../src/features/annotations/anchor.ts';
import { KEY, read } from '../../src/features/annotations/index.ts';
import { createAnnotationService } from '../../src/features/annotations/service.ts';

test('the same annotation service works with an in-memory metadata adapter', () => {
  const storage = new Map();
  const cell = {
    id: 'a',
    type: 'markdown',
    getMetadata: (key) => storage.get(key),
    setMetadata: (key, v) => storage.set(key, v),
    deleteMetadata: (key) => storage.delete(key)
  };
  let writable = true,
    count = 0;
  const service = createAnnotationService(
    () => writable,
    () => count++
  );
  const snap = anchor('A test', 2, 6);
  const first = service.add(cell, snap, 'blue', 'original');
  assert.equal(first.existing, false);
  assert.equal(service.add(cell, snap, 'gold', 'additional').existing, true);
  assert.equal(read(cell)[0].color, 'blue');
  assert.equal(storage.get(KEY)[0].replies[0].text, 'additional');
  const remove = () => service.update(cell, first.note.id, () => null);
  writable = false;
  assert.equal(remove(), false);
  assert.equal(storage.has(KEY), true);
  writable = true;
  assert.equal(remove(), true);
  assert.equal(storage.has(KEY), false);
  assert.equal(count, 3);
});
