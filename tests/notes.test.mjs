import test from 'node:test';
import assert from 'node:assert/strict';
import {AnnotationIndex, noteKey} from '../annotations.mjs';
import {sqliteStore} from '../pdf-store.mjs';

const hash = '0'.repeat(64);
const note = (body, id = 'a') => ({
  id, body, quote: 'quote', left: '', right: '', start: 0, color: 'mint', replies: []
});
const version = (revision, ...notes) => ({revision, pages: notes.length ? [[0, notes]] : []});
const choose = choice => async conflicts => new Map(conflicts.map(({id}) => [id, choice]));
const noPrompt = () => assert.fail('Unexpected conflict');

function setup() {
  let state = version(1, note('original'));
  const request = async (_, data) => {
    if (!data) return structuredClone(state);
    if (data.pages) {
      if (state.revision !== data.revision) throw Object.assign(Error(), {status:409});
      state = {revision: state.revision + 1, pages: structuredClone(data.pages)};
    }
    return {revision:state.revision};
  };
  const store = sqliteStore(request, hash, structuredClone(state), 2);
  return {store, read: () => state, set: next => {state = next;}};
}

test('copied cells keep distinct targets through edits, moves and deletion', () => {
  const a = note('A'), b = note('B');
  const widgets = [a,b].map((n,i) => ({model:{id:String(i),getMetadata:()=>[n]}}));
  const index = new AnnotationIndex();
  index.collect(widgets);
  const keys = widgets.map(w => noteKey(w.model, a));
  assert.notEqual(keys[0], keys[1]);
  assert.deepEqual(keys.map(k => index.find(k).i), [0,1]);
  b.body = 'updated';
  index.collect(widgets.reverse());
  assert.deepEqual(keys.map(k => index.find(k).note.body), ['A','updated']);
  assert.equal(index.find(keys[0]).i, 1);
  index.collect(widgets.slice(1));
  assert.equal(index.find(keys[1]), undefined);
  assert.notEqual(noteKey({id:'a:b'}, note('', 'c')), noteKey({id:'a'},note('', 'b:c')));
});

test('live three-way merge combines independent edits, additions and deletion', async () => {
  const {store,set,read} = setup();
  store.pages.set(0,[note('mine','b')]);
  set(version(2,note('original'),note('theirs','c')));
  await assert.rejects(store.save(store.pages), {status:409});
  await store.merge(noPrompt);
  assert.deepEqual(read().pages[0][1].map(n=>n.id), ['c','b']);
  assert.equal(store.conflicted, false);
  await store.save(store.pages);
  assert.equal(read().revision, 4);
});

for (const choice of ['left','right','both']) {
  test('409 conflict and v1 backup use the selected version: ' + choice, async () => {
    const {store,set,read} = setup();
    store.pages.get(0)[0].body = 'mine';
    set(version(2,note('theirs')));
    await assert.rejects(store.save(store.pages), {status:409});
    const backup = structuredClone(store.backup());
    await store.merge(choose(choice));
    const expected = {left:['theirs'],right:['mine'],both:['theirs','mine']}[choice];
    assert.deepEqual(read().pages[0][1].map(n=>n.body),expected);
    assert.equal(new Set(store.pages.get(0).map(n=>n.id)).size,expected.length);
    const reopened = sqliteStore(async()=>({revision:3}),hash,version(2,note('theirs')),2);
    await reopened.merge(choose(choice), backup);
    assert.deepEqual(reopened.pages.get(0).map(n=>n.body),expected);
  });
}

test('cancel, repeat conflict and retry never publish unconfirmed changes', async () => {
  const {store,set,read} = setup();
  store.pages.get(0)[0].body = 'pending';
  set(version(2,note('remote')));
  await assert.rejects(store.save(store.pages),{status:409});
  assert.equal(await store.merge(()=>null), null);
  await assert.rejects(store.merge(conflicts => {
    set(version(3,note('newer')));
    return choose('both')(conflicts);
  }), {status:409});
  assert.equal(store.conflicted, true);
  assert.deepEqual(store.pages.get(0),[note('pending')]);
  assert.equal(read().revision,3);
  await store.merge(choose('both'));
  assert.equal(read().revision,4);
});

test('pending delete requires a choice on import, normal missing IDs never delete', async () => {
  const {store,set,read} = setup();
  store.pages.clear();
  set(version(2,note('edited')));
  await assert.rejects(store.save(store.pages),{status:409});
  const backup = store.backup();
  assert.deepEqual(backup.deleted,['a']);
  await store.merge(choose('left'));
  await store.merge(noPrompt,{version:1,hash,pages:[]});
  assert.equal(read().revision,2);
  await store.merge(choose('right'),backup);
  assert.deepEqual(read().pages,[]);
});

test('a failed import keeps the original, matching IDs skip identical backups', async () => {
  const store = sqliteStore(async()=>{throw Error('disk')},hash,version(1,note('first')),2);
  assert.equal(await store.merge(noPrompt,store.backup()),false);
  const backup = {version:1,hash,pages:[[0,[note('new','b')]]]};
  await assert.rejects(store.merge(noPrompt,backup), /disk/);
  assert.deepEqual(store.pages.get(0),[note('first')]);
});
