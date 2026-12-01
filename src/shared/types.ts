export const FONT = { min: 14, max: 32, step: 2, initial: 20 } as const;
export const PDF_ZOOM = { min: 0.5, max: 2, step: 0.1, initial: 1 } as const;
export const DEFAULT_PREFERENCES: Preferences = { sidebarVisible: true, pdfScale: 1, pdfMode: 'manual', theme: 'light', fontFamily: 'serif', lineHeight: 1.9, readingWidth: 760, txtChapters: true };
export const CHANNEL = {
  bootstrap: 'reader:bootstrap', open: 'reader:open', library: 'reader:library', save: 'reader:save',
  preferences: 'reader:preferences', bookmark: 'reader:bookmark', timer: 'reader:timer', alarm: 'reader:alarm',
  closing: 'reader:closing', closeReady: 'reader:close-ready', warning: 'reader:warning',
  manage: 'reader:manage', relocate: 'reader:relocate', drop: 'reader:drop', batch: 'reader:batch', cancelBatch: 'reader:cancel-batch',
  fullscreen: 'reader:fullscreen', backup: 'reader:backup', encoding: 'reader:encoding'
} as const;
export const BOOK_FORMATS = ['txt', 'epub', 'pdf', 'docx', 'doc', 'md', 'rtf', 'odt', 'html'] as const;
export const BOOK_EXTENSIONS = [...BOOK_FORMATS, 'markdown', 'htm'];
export type BookFormat = typeof BOOK_FORMATS[number];
export const FORMAT_LABEL = 'TXT、EPUB、PDF、DOCX、DOC、Markdown、RTF、ODT 或 HTML';
export const TXT_ENCODINGS = ['auto', 'utf8', 'gbk', 'gb18030'] as const;
export type TxtEncoding = typeof TXT_ENCODINGS[number];
export interface ImportItem { name: string; status: 'success' | 'error' | 'duplicate'; message?: string }
export interface BatchProgress { items: ImportItem[]; total: number; running: boolean; library?: LibraryEntry[] }
export interface BackupPreview { books: number; bookmarks: number; added: number; conflicts: { id: string; name: string }[] }
export interface BackupResult { error?: string; cancelled?: boolean; preview?: BackupPreview; library?: LibraryEntry[]; preferences?: Preferences; fontSize?: number }
export type BackupCommand = { action: 'export' | 'preview' | 'cancel' } | { action: 'merge'; choices: Record<string, 'local' | 'incoming'>; settings: boolean };
export interface Anchor { offset: number; top: number }
export interface TextLink { start: number; end: number; target: string }
export interface TextBlock { start: number; end: number; text: string; kind?: 'heading' | 'list' | 'table' | 'image' | 'code' | 'quote'; level?: number; cells?: string[][]; image?: { src?: string; alt: string }; links?: TextLink[]; inlineCode?: { start: number; end: number }[] }
export interface TocEntry { title: string; anchor: Anchor; children: TocEntry[] }
export interface Bookmark { id: string; label: string; anchor: Anchor; createdAt: number }
export interface Preferences { sidebarVisible: boolean; pdfScale: number; pdfMode: 'manual' | 'width' | 'page'; theme: 'light' | 'dark' | 'system'; fontFamily: 'serif' | 'sans'; lineHeight: number; readingWidth: number; txtChapters: boolean }
export interface TimerState { elapsedMs: number; alarmAt: number | null }
export interface TimerSnapshot extends TimerState { running: boolean; sampledAt: number }
export type TimerCommand = { action: 'start' | 'pause' | 'reset' | 'cancelAlarm' } | { action: 'setAlarm'; at: number };
export interface FileRecord {
  id: string; path: string; size: number; mtimeMs: number; length: number;
  anchor: Anchor; readAt: number; format: BookFormat; title?: string; bookmarks: Bookmark[];
  fingerprint?: string; contentVersion?: number; recovery?: { anchor: Anchor; bookmarks: Bookmark[]; length: number; fingerprint?: string; contentVersion?: number };
  txtEncoding?: TxtEncoding; needsVerification?: boolean;
  mobileContent?: string;
}
export interface ReaderState {
  schemaVersion: 4; fontSize: number; recent: { id: string; path: string } | null;
  files: Record<string, FileRecord>; preferences: Preferences; timer: TimerState;
}
export interface LibraryEntry {
  id: string; name: string; title?: string; format: BookFormat; length: number;
  anchor: Anchor; readAt: number; bookmarks: Bookmark[];
}
export interface ReaderDocument {
  id: string; name: string; encoding: string; blocks: TextBlock[]; length: number;
  anchor: Anchor; changed: boolean; empty: boolean; format: BookFormat; title?: string; pdfData?: Uint8Array;
  toc?: TocEntry[]; destinations?: Record<string, Anchor>; notices?: string[]; contentVersion?: number;
  txtEncoding?: TxtEncoding;
}
export type OpenResult = { status: 'opened'; document: ReaderDocument; library: LibraryEntry[] } | { status: 'cancelled' | 'stale' } | { status: 'error'; message: string };
export interface SaveInput { fontSize: number; position?: { id: string; anchor: Anchor; pageCount?: number } }
export type BookmarkCommand = { action: 'add'; fileId: string; anchor: Anchor; label: string } | { action: 'remove'; fileId: string; bookmarkId: string };
export interface MutationResult { error?: string }
export type ManageCommand = { action: 'remove' | 'reset' | 'keep'; fileId: string };
export interface DesktopAPI {
  readonly platform?: 'android' | 'web';
  readonly fullscreenActive?: boolean;
  onBack?(callback: () => void): () => void;
  onBackground?(callback: () => void): () => void;
  minimize?(): Promise<void>;
  bootstrap(): Promise<{ fontSize: number; result: OpenResult; library: LibraryEntry[]; preferences: Preferences; timer: TimerSnapshot; warning?: string }>;
  openFile(): Promise<OpenResult>;
  importDropped(files: File[]): Promise<OpenResult>;
  cancelImport(): Promise<void>;
  onBatch(callback: (progress: BatchProgress) => void): () => void;
  fullscreen(action: 'toggle' | 'exit'): Promise<boolean>;
  backup(command: BackupCommand): Promise<BackupResult>;
  encoding(input: { action: 'preview' | 'confirm' | 'cancel'; id: string; encoding?: TxtEncoding }): Promise<OpenResult>;
  openLibrary(id: string): Promise<OpenResult>;
  relocate(id: string, asNew?: boolean): Promise<OpenResult>;
  manage(input: ManageCommand): Promise<MutationResult & { library: LibraryEntry[] }>;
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
