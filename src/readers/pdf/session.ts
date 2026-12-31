import { threeWay, type Choice } from '../../core/merge/three-way.ts';
import { SyncEngine } from '../../core/sync/engine.ts';
import type { Repository } from '../../core/storage/repository.ts';
import type { Position } from '../../features/annotations/model.ts';
import { backupPages, index, toPages, type Entry, type Backup, type Pages } from './pages.ts';

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)))
  );
}

const strategy = threeWay<Entry>(same, ({ page, note }) => {
  const id = crypto.randomUUID();
  return [id, { page, note: { ...note, id } }];
});

export function createSession(
  repository: Repository<Entry, Position>,
  hash: string,
  count: number,
  saved: { pages: Pages; revision: number; position?: Position },
  migrationWarning = false
) {
  const { pages, position } = saved;
  const engine = new SyncEngine(repository, { revision: saved.revision, values: index(pages) }, strategy);
  return {
    pages,
    position,
    migrationWarning,
    get conflicted() {
      return engine.conflicted;
    },
    close: () => engine.close(),
    backup(pos?: Position): Backup {
      const deleted = engine.deleted(index(pages));
      return { version: 1, hash, pages: [...pages], position: pos, ...(deleted.length ? { deleted } : {}) };
    },
    save(changes: Pages | null, pos?: Position) {
      return engine.save(changes && index(changes), pos);
    },
    async prepare(backup?: Backup | null, pos?: Position) {
      const incoming = backup
        ? { values: index(backupPages(backup, hash, count)), deleted: backup.deleted ?? [], position: pos }
        : undefined;
      const plan = await engine.prepare(index(pages), incoming);
      return {
        conflicts: plan.conflicts,
        async apply(choices: ReadonlyMap<string, Choice>) {
          const result = await plan.apply(choices);
          pages.clear();
          for (const [page, notes] of toPages(result.values)) pages.set(page, notes);
          return result.changed;
        }
      };
    }
  };
}
export type PdfSession = ReturnType<typeof createSession>;
