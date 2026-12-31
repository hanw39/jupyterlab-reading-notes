import type { Request } from '../http/client.ts';
// A document is identified by its bytes. Neither its path nor the PDF is stored.
export async function fingerprint(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('');
}
async function openLegacy() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('jupyterlab-reading-notes', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('documents');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return db;
}
function legacyRead(db: IDBDatabase, key: string) {
  return new Promise<LegacyRecord | undefined>((resolve, reject) => {
    const req = db.transaction('documents').objectStore('documents').get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export const local = () => ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);
const validHash = /^[a-f0-9]{64}$/;
interface LegacyRecord {
  pages?: unknown[];
}
let migrating: ReturnType<typeof migrateAll> | undefined;
async function migrateAll(request: Request) {
  if (!local() || !globalThis.indexedDB) return { added: 0, errors: [] };
  if (
    indexedDB.databases &&
    !(await indexedDB.databases()).some((d) => d.name === 'jupyterlab-reading-notes')
  ) {
    return { added: 0, errors: [] };
  }
  const db = await openLegacy(),
    errors: string[] = [];
  let added = 0;
  try {
    const keys = await new Promise<IDBValidKey[]>((ok, fail) => {
      const req = db.transaction('documents').objectStore('documents').getAllKeys();
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const hashes = new Set(
      keys.map((k) => String(k).replace(/:position$/, '')).filter((k) => validHash.test(k))
    );
    if (!hashes.size) return { added, errors };
    const { instance } = await request<{ instance: string }>('status');
    if (!/^[a-f0-9]{32}$/.test(instance)) throw Error('未识别的本机批注数据库');
    for (const hash of hashes) {
      try {
        const [saved, pos] = await Promise.all([legacyRead(db, hash), legacyRead(db, hash + ':position')]);
        const payload = { op: 'migrate', pages: saved?.pages || [], position: pos };
        const key = 'rn:import:' + instance + ':' + hash;
        const stamp = await fingerprint(new TextEncoder().encode(JSON.stringify(payload)));
        try {
          if (localStorage.getItem(key) === stamp) continue;
        } catch {}
        const result = await request<{ added: number }>(hash, payload);
        added += result.added;
        // Keep old records intact. A new SQLite instance can recover them again.
        try {
          localStorage.setItem(key, stamp);
        } catch {}
      } catch {
        errors.push(hash);
      }
    }
  } finally {
    db.close();
  }
  return { added, errors };
}

export function migrate(request: Request) {
  return (migrating ??= migrateAll(request));
}
