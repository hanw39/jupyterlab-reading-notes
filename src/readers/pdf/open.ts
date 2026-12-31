// Only this composition point connects a PDF session to the local Jupyter API.
import type { Request } from '../../infrastructure/http/client.ts';
import { pdfRepository, type Saved } from '../../infrastructure/repositories/pdf.ts';
import { local, migrate } from '../../infrastructure/repositories/migration.ts';
import { createSession } from './session.ts';

export function sqliteStore(
  request: Request,
  hash: string,
  saved: Saved,
  count = Infinity,
  warning = false
) {
  const { repository, decode } = pdfRepository(request, hash, count);
  return createSession(repository, hash, count, decode(saved), warning);
}

export async function loadStore(hash: string, count: number, request: Request) {
  if (!local()) throw Error('本机 SQLite 仅支持本机 JupyterLab');
  const migration = await migrate(request).catch((error) => ({
    errors: error.status === 404 ? [] : [hash]
  }));
  return sqliteStore(request, hash, await request<Saved>(hash), count, migration.errors.includes(hash));
}
