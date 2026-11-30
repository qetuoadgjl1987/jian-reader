export const FONT = { min: 14, max: 32, step: 2, initial: 20 } as const;
export const PDF_ZOOM = { min: 0.5, max: 2, step: 0.1, initial: 1 } as const;
export const CHANNEL = {
  bootstrap: 'reader:bootstrap', open: 'reader:open', library: 'reader:library', save: 'reader:save',
  preferences: 'reader:preferences', bookmark: 'reader:bookmark', timer: 'reader:timer', alarm: 'reader:alarm',
  closing: 'reader:closing', closeReady: 'reader:close-ready', warning: 'reader:warning'
} as const;
export type BookFormat = 'txt' | 'epub' | 'pdf';
export interface Anchor { offset: number; top: number }
export interface TextBlock { start: number; end: number; text: string }
export interface Bookmark { id: string; label: string; anchor: Anchor; createdAt: number }
export interface Preferences { sidebarVisible: boolean; pdfScale: number }
export interface TimerState { elapsedMs: number; alarmAt: number | null }
export interface TimerSnapshot extends TimerState { running: boolean; sampledAt: number }
export type TimerCommand = { action: 'start' | 'pause' | 'reset' | 'cancelAlarm' } | { action: 'setAlarm'; at: number };
export interface FileRecord {
  id: string; path: string; size: number; mtimeMs: number; length: number;
  anchor: Anchor; readAt: number; format: BookFormat; title?: string; bookmarks: Bookmark[];
}
export interface ReaderState {
  schemaVersion: 2; fontSize: number; recent: { id: string; path: string } | null;
  files: Record<string, FileRecord>; preferences: Preferences; timer: TimerState;
}
export interface LibraryEntry {
  id: string; name: string; title?: string; format: BookFormat; length: number;
  anchor: Anchor; readAt: number; bookmarks: Bookmark[];
}
export interface ReaderDocument {
  id: string; name: string; encoding: string; blocks: TextBlock[]; length: number;
  anchor: Anchor; changed: boolean; empty: boolean; format: BookFormat; title?: string; pdfData?: Uint8Array;
}
export type OpenResult = { status: 'opened'; document: ReaderDocument; library: LibraryEntry[] } | { status: 'cancelled' | 'stale' } | { status: 'error'; message: string };
export interface SaveInput { fontSize: number; position?: { id: string; anchor: Anchor; pageCount?: number } }
export type BookmarkCommand = { action: 'add'; fileId: string; anchor: Anchor; label: string } | { action: 'remove'; fileId: string; bookmarkId: string };
export interface MutationResult { error?: string }
export interface DesktopAPI {
  bootstrap(): Promise<{ fontSize: number; result: OpenResult; library: LibraryEntry[]; preferences: Preferences; timer: TimerSnapshot; warning?: string }>;
  openFile(): Promise<OpenResult>;
  openLibrary(id: string): Promise<OpenResult>;
  save(input: SaveInput): Promise<MutationResult>;
  setPreferences(input: Partial<Preferences>): Promise<MutationResult>;
  bookmark(input: BookmarkCommand): Promise<MutationResult & { library: LibraryEntry[] }>;
  timer(input: TimerCommand): Promise<MutationResult & { timer: TimerSnapshot }>;
  onAlarm(callback: () => void): () => void;
  onClosing(callback: () => void): () => void;
  closeReady(): void;
  onWarning(callback: (message: string) => void): () => void;
}
declare global { interface Window { reader: DesktopAPI } }
