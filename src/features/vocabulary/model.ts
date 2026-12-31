import type { Anchor } from '../annotations/model.ts';
export interface Source extends Anchor {
  cell: string;
  index: number;
  kind: 'pdf' | 'notebook';
  path: string;
  context: string;
}
export interface Word {
  word: string;
  hits: number;
  phonetic: string;
  meaning: string;
  lemma: string;
  sources: Source[];
  review: boolean;
}
export interface Lookup {
  total?: number;
  entry?: Word;
  message?: string;
  error?: string;
}
export interface Installation {
  phase: string;
  percent: number;
  error: 'network' | 'storage' | 'integrity';
}

export interface VocabularyRepository {
  list(
    query: string,
    review: boolean,
    offset: number
  ): Promise<{ total: number; count: number; entries: Word[] }>;
  lookup(source: Source): Promise<Lookup>;
  dictionary(start?: boolean): Promise<Installation>;
  pronounce(word: string, lang: string): Promise<{ audio: string }>;
  review(word: string, review: boolean): Promise<void>;
  remove(word: string): Promise<void>;
}
