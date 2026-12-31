import { RevisionConflict, type Repository } from '../../core/storage/repository.ts';
import type { Position } from '../../features/annotations/model.ts';
import { backupPages, index, toPages, type Entry } from '../../readers/pdf/pages.ts';
import type { Request } from '../http/client.ts';

export interface Saved {
  revision: number;
  pages: unknown;
  position?: Position;
}
function validate(revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw Error('数据库版本无效');
  return revision;
}
export function pdfRepository(request: Request, hash: string, count: number) {
  function decode(data: Saved) {
    return {
      revision: validate(data.revision),
      pages: backupPages({ version: 1, hash, pages: data.pages }, hash, count),
      position: data.position
    };
  }
  const repository: Repository<Entry, Position> = {
    async load() {
      const data = decode(await request<Saved>(hash));
      return { revision: data.revision, values: index(data.pages) };
    },
    async commit({ revision, values }, position) {
      try {
        const result = await request<{ revision: number }>(hash, {
          op: 'save',
          revision,
          pages: [...toPages(values)],
          position
        });
        return validate(result.revision);
      } catch (error) {
        if ((error as { status?: number })?.status === 409) throw new RevisionConflict();
        throw error;
      }
    },
    async savePosition(position) {
      await request(hash, { op: 'save', position });
    }
  };
  return { repository, decode };
}
