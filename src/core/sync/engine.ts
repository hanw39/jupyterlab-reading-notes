import type { Choice, Conflict, MergeStrategy, Snapshot } from '../merge/three-way.ts';
import { RevisionConflict, type Repository, type Versioned } from '../storage/repository.ts';

export interface PendingMerge<T> {
  conflicts: readonly Conflict<T>[];
  apply(choices: ReadonlyMap<string, Choice>): Promise<{ values: Snapshot<T>; changed: boolean }>;
}

export class SyncEngine<T, P> {
  private readonly repository: Repository<T, P>;
  private readonly strategy: MergeStrategy<T>;
  private baseline: Versioned<T>;
  private tail: Promise<void> = Promise.resolve();
  private blocked = false;
  private closed = false;
  private generation = 0;

  constructor(repository: Repository<T, P>, initial: Versioned<T>, strategy: MergeStrategy<T>) {
    this.repository = repository;
    this.baseline = structuredClone(initial);
    this.strategy = strategy;
  }
  get conflicted() {
    return this.blocked;
  }
  close() {
    this.closed = true;
  }
  deleted(values: Snapshot<T>) {
    return [...this.baseline.values.keys()].filter((key) => !values.has(key));
  }
  private enqueue<R>(operation: () => Promise<R>) {
    if (this.closed) return Promise.reject<R>(Error('Closed session'));
    const task = this.tail.then(operation);
    this.tail = task.then(
      () => {},
      () => {}
    );
    return task;
  }
  private async write(next: Versioned<T>, position?: P) {
    try {
      const revision = await this.repository.commit(next, position);
      this.baseline = { revision, values: next.values };
      this.blocked = false;
    } catch (error) {
      if (error instanceof RevisionConflict) this.blocked = true;
      throw error;
    }
  }
  save(changes: Snapshot<T> | null, position?: P) {
    const snapshot = structuredClone(changes);
    const pos = structuredClone(position);
    return this.enqueue(async () => {
      if (snapshot) {
        this.generation++;
        if (this.blocked) throw new RevisionConflict();
        await this.write({ revision: this.baseline.revision, values: snapshot }, pos);
      } else if (pos !== undefined) {
        await this.repository.savePosition(pos);
      }
    });
  }
  prepare(
    local: Snapshot<T>,
    backup?: { values: Snapshot<T>; deleted: string[]; position?: P }
  ): Promise<PendingMerge<T>> {
    const working = structuredClone(local);
    const incoming = structuredClone(backup);
    return this.enqueue(async () => {
      if (incoming && this.blocked) throw new RevisionConflict();
      const generation = this.generation;
      const current = incoming
        ? { revision: this.baseline.revision, values: working }
        : await this.repository.load();
      const plan = incoming
        ? this.strategy.plan(working, incoming.values, { deleted: incoming.deleted })
        : this.strategy.plan(current.values, working, { base: this.baseline.values });
      // A decision can take minutes. No I/O queue is held while the caller decides.
      return {
        conflicts: structuredClone(plan.conflicts),
        apply: (choices) =>
          this.enqueue(async () => {
            if (this.closed || generation !== this.generation) throw new RevisionConflict();
            const result = this.strategy.resolve(plan, choices);
            this.generation++;
            if (result.changed) {
              await this.write({ values: result.values, revision: current.revision }, incoming?.position);
            } else if (!incoming) {
              // Choosing only remote values skips commit, so recheck the version
              // if a dialog could have been open during another writer's edit.
              if (plan.conflicts.length && (await this.repository.load()).revision !== current.revision) {
                this.blocked = true;
                throw new RevisionConflict();
              }
              this.baseline = current;
              this.blocked = false;
            } else if (incoming.position !== undefined) {
              await this.repository.savePosition(incoming.position);
            }
            return structuredClone(result);
          })
      };
    });
  }
}
