import type { Request } from '../http/client.ts';
import type { VocabularyRepository } from '../../features/vocabulary/model.ts';

export function vocabularyRepository(request: Request): VocabularyRepository {
  return {
    list(q, review, offset) {
      const query = new URLSearchParams({ q, review: review ? '1' : '0', offset: String(offset) });
      return request('vocabulary?' + query);
    },
    lookup: (source) => request('vocabulary', { op: 'lookup', source }),
    dictionary: (start) => request('dictionary', start ? { op: 'install' } : undefined),
    pronounce: (word, lang) => request('vocabulary', { op: 'audio', word, lang }),
    review: (word, review) => request('vocabulary', { op: 'review', word, review }),
    remove: (word) => request('vocabulary', { op: 'remove', word })
  };
}
