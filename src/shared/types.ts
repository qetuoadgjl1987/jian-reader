export const FONT = { min: 14, max: 32, step: 2, initial: 20 } as const;
export const CHANNEL = { bootstrap: 'reader:bootstrap', open: 'reader:open', save: 'reader:save', closing: 'reader:closing', closeReady: 'reader:close-ready', warning: 'reader:warning' } as const;
export interface Anchor { offset: number; top: number }
export interface TextBlock { start: number; end: number; text: string }
export interface FileRecord {
  id: string; path: string; size: number; mtimeMs: number; length: number;
  anchor: Anchor; readAt: number;
}
export interface ReaderState {
  schemaVersion: 1; fontSize: number; recent: { id: string; path: string } | null;
  files: Record<string, FileRecord>;
}
export interface ReaderDocument {
  id: string; name: string; encoding: string; blocks: TextBlock[]; length: number;
  anchor: Anchor; changed: boolean; empty: boolean;
}
export type OpenResult = { status: 'opened'; document: ReaderDocument } | { status: 'cancelled' | 'stale' } | { status: 'error'; message: string };
export interface SaveInput { fontSize: number; position?: { id: string; anchor: Anchor } }
export interface DesktopAPI {
  bootstrap(): Promise<{ fontSize: number; result: OpenResult; warning?: string }>;
  openFile(): Promise<OpenResult>;
  save(input: SaveInput): Promise<{ error?: string }>;
  onClosing(callback: () => void): () => void;
  closeReady(): void;
  onWarning(callback: (message: string) => void): () => void;
}
declare global { interface Window { reader: DesktopAPI } }
