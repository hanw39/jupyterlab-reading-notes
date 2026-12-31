import { test } from 'node:test';
import assert from 'node:assert/strict';
import { threeWay } from '../../src/core/merge/three-way.ts';
import { RevisionConflict } from '../../src/core/storage/repository.ts';
import { SyncEngine } from '../../src/core/sync/engine.ts';

// Numbers, not PDF payloads. This fixture has no Jupyter, DOM, or HTTP dependencies.
const data = (n) => new Map([['score', n]]);
const strategy = threeWay(Object.is, (value) => ['other', value]);
function fixture(policy = strategy) {
  let state = { values: data(2), revision: 1 };
  const positions = [];
  const repository = {
    load: async () => structuredClone(state),
    commit: async (next) => {
      if (state.revision !== next.revision) throw new RevisionConflict();
      state = { values: next.values, revision: next.revision + 1 };
      return state.revision;
    },
    savePosition: async (value) => {
      positions.push(value);
    }
  };
  return {
    engine: new SyncEngine(repository, state, policy),
    update: (value) => {
      state = { values: data(value), revision: state.revision + 1 };
    },
    current: () => state,
    positions
  };
}

test('compare is pure and resolving both versions delegates copying to the caller', () => {
  const left = data(5),
    right = data(8);
  const plan = strategy.plan(left, right, { base: data(2) });
  assert.deepEqual(plan.conflicts, [{ id: 'score', left: 5, right: 8 }]);
  assert.throws(() => strategy.resolve(plan, new Map()), /Unresolved/);
  assert.deepEqual(
    strategy.resolve(plan, new Map([['score', 'both']])).values,
    new Map([
      ['score', 5],
      ['other', 8]
    ])
  );
  assert.deepEqual(left, data(5));
  assert.deepEqual(right, data(8));
});

test('a replaceable policy can combine counters without user input', async () => {
  const sum = {
    plan(current, incoming, { base }) {
      const value = current.get('score') + incoming.get('score') - base.get('score');
      return { values: data(value), changed: true, conflicts: [] };
    },
    resolve: (plan) => ({ values: plan.values, changed: plan.changed })
  };
  const { engine, update, current } = fixture(sum);
  update(5);
  const pending = await engine.prepare(data(4));
  assert.deepEqual(pending.conflicts, []);
  await pending.apply(new Map());
  assert.deepEqual(current().values, data(7));
});

test('a pending decision does not hold the queue or let position writes advance the baseline', async () => {
  const { engine, positions, update, current } = fixture();
  update(5);
  const plan = await engine.prepare(data(8));
  await engine.save(null, 42);
  assert.deepEqual(positions, [42]);
  assert.equal(current().revision, 2);
  await plan.apply(new Map([['score', 'right']]));
  assert.deepEqual(current().values, data(8));
  await assert.rejects(plan.apply(new Map([['score', 'left']])), RevisionConflict);
});

test('a stale proposal cannot overwrite a subsequent local save', async () => {
  const { engine, current } = fixture();
  const plan = await engine.prepare(data(3));
  await engine.save(data(4));
  await assert.rejects(plan.apply(new Map()), RevisionConflict);
  assert.deepEqual(current().values, data(4));
});

test('closing a session invalidates pending decisions without cancelling accepted writes', async () => {
  const { engine, current } = fixture();
  const plan = await engine.prepare(data(3));
  const accepted = engine.save(data(6));
  engine.close();
  await accepted;
  await assert.rejects(plan.apply(new Map()), /Closed/);
  assert.deepEqual(current().values, data(6));
});

test('deleting the same item on both sides is a no-op and partial imports keep absent data', () => {
  const empty = new Map();
  assert.equal(strategy.plan(empty, empty, { base: data(2) }).changed, false);
  assert.deepEqual(strategy.plan(data(2), empty, { deleted: [] }).values, data(2));
  assert.throws(() =>
    strategy.resolve(strategy.plan(data(2), empty, { deleted: ['score'] }), new Map([['score', 'both']]))
  );
});

test('accepting only remote values rechecks a revision changed during comparison', async () => {
  const { engine, update, current } = fixture();
  update(5);
  const pending = await engine.prepare(data(7));
  update(6);
  await assert.rejects(pending.apply(new Map([['score', 'left']])), RevisionConflict);
  assert.equal(engine.conflicted, true);
  const retry = await engine.prepare(data(7));
  const result = await retry.apply(new Map([['score', 'left']]));
  assert.deepEqual(result.values, data(6));
  assert.equal(current().revision, 3);
  assert.equal(engine.conflicted, false);
});
