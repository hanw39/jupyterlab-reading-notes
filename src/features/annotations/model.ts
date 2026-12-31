export interface Anchor {
  start: number;
  quote: string;
  left: string;
  right: string;
}
export interface Reply {
  text: string;
  author?: string;
  mode?: string;
  message?: string;
  chat?: string;
  ai?: boolean;
}
export type Color = 'gold' | 'mint' | 'blue' | 'rose' | 'line';
export interface Note extends Anchor {
  id: string;
  color: Color;
  body: string;
  replies: Reply[];
  done?: boolean;
  review?: boolean;
}
export interface Position {
  cellId: string;
  index: number;
  fraction: number;
}
export interface NoteCell {
  id: string;
  type: string;
  getMetadata(key: string): unknown;
  setMetadata(key: string, notes: Note[]): void;
  deleteMetadata(key: string): void;
}
