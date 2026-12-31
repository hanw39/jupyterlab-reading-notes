import type { Snapshot } from '../merge/three-way.ts';

export interface Versioned<T> {
  revision: number;
  values: Snapshot<T>;
}
export interface Repository<T, P> {
  load(): Promise<Versioned<T>>;
  commit(snapshot: Versioned<T>, position?: P): Promise<number>;
  savePosition(position: P): Promise<void>;
}

// Transport adapters translate their own concurrency errors at this boundary.
export class RevisionConflict extends Error {
  constructor() {
    super('Revision changed');
  }
}
