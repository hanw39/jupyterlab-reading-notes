// Values are immutable snapshots. Missing values represent deletions.
export type Snapshot<T> = ReadonlyMap<string, T>;
export interface Conflict<T> {
  id: string;
  left: T | undefined;
  right: T | undefined;
}
export type Choice = 'left' | 'right' | 'both';
export interface MergePlan<T> {
  readonly values: Snapshot<T>;
  readonly conflicts: readonly Conflict<T>[];
  readonly changed: boolean;
}
export type Source<T> = { base: Snapshot<T> } | { deleted: readonly string[] };
export interface MergeStrategy<T> {
  plan(current: Snapshot<T>, incoming: Snapshot<T>, source: Source<T>): MergePlan<T>;
  resolve(
    plan: MergePlan<T>,
    choices: ReadonlyMap<string, Choice>
  ): { values: Snapshot<T>; changed: boolean };
}

export function threeWay<T>(
  equal: (a: T, b: T) => boolean,
  duplicate: (item: T) => readonly [string, T]
): MergeStrategy<T> {
  function same(a: T | undefined, b: T | undefined) {
    return a === b || (a !== undefined && b !== undefined && equal(a, b));
  }
  function put(values: Map<string, T>, id: string, item: T | undefined) {
    if (item === undefined) values.delete(id);
    else values.set(id, item);
  }
  return {
    plan(current, incoming, source) {
      const values = new Map(current);
      const conflicts: Conflict<T>[] = [];
      const base = 'base' in source ? source.base : undefined;
      // Importing a partial snapshot must never implicitly delete absent records.
      const ids = new Set([
        ...incoming.keys(),
        ...('deleted' in source ? source.deleted : source.base.keys())
      ]);
      let changed = false;
      for (const id of ids) {
        const left = current.get(id),
          right = incoming.get(id);
        if (same(left, right) || (base && same(base.get(id), right))) continue;
        if (base ? same(base.get(id), left) : left === undefined) {
          put(values, id, right);
          changed = true;
        } else conflicts.push({ id, left, right });
      }
      return { values, conflicts, changed };
    },
    resolve(plan, choices) {
      const values = new Map(plan.values);
      let changed = plan.changed;
      for (const { id, left, right } of plan.conflicts) {
        const choice = choices.get(id);
        if (choice === 'left') continue;
        if (choice === 'right') put(values, id, right);
        else if (choice === 'both' && left !== undefined && right !== undefined) {
          const [key, copy] = duplicate(right);
          if (values.has(key) || plan.conflicts.some((item) => item.id === key))
            throw Error('Duplicate identifier');
          values.set(key, copy);
        } else throw Error('Unresolved conflict');
        changed = true;
      }
      return { values, changed };
    }
  };
}
