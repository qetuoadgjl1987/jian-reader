import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FONT, PDF_ZOOM, DEFAULT_PREFERENCES, BOOK_FORMATS, TXT_ENCODINGS, type ReaderState, type SaveInput, type FileRecord, type LibraryEntry, type Preferences, type BookmarkCommand, type Bookmark, type ManageCommand } from '../shared/types';
import { clampPosition } from '../core/position';
import { fileId } from './identity';

export const defaults = (): ReaderState => ({
  schemaVersion: 4, fontSize: FONT.initial, recent: null, files: {},
  preferences: { ...DEFAULT_PREFERENCES }, timer: { elapsedMs: 0, alarmAt: null }
});
export function validFont(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= FONT.min && Number(value) <= FONT.max && (Number(value) - FONT.min) % FONT.step === 0;
}
const validTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const validAnchor = (value: unknown): value is FileRecord['anchor'] => !!value && Number.isFinite((value as FileRecord['anchor']).offset) && Number.isFinite((value as FileRecord['anchor']).top);
const validScale = (value: unknown): value is number => typeof value === 'number' && value >= PDF_ZOOM.min && value <= PDF_ZOOM.max;

export function validateState(value: unknown): ReaderState {
  const raw = value as ReaderState;
  if (!raw || ![1, 2, 3, 4].includes(raw.schemaVersion) || !validFont(raw.fontSize) || !raw.files || typeof raw.files !== 'object' || Array.isArray(raw.files)) throw new Error('Invalid state');
  const legacy = Number(raw.schemaVersion) === 1, result = defaults(); result.fontSize = raw.fontSize;
  for (const [id, item] of Object.entries(raw.files)) {
    if (!item || typeof item.path !== 'string' || !(path.isAbsolute(item.path) || /^[a-z]:[\\/]/i.test(item.path)) || !/^[a-f0-9]{64}$/.test(id) || (Number(raw.schemaVersion) < 3 && id !== fileId(item.path)) || item.id !== id ||
      !Number.isSafeInteger(item.size) || item.size < 0 || !validTime(item.mtimeMs) ||
      !Number.isSafeInteger(item.length) || item.length < 0 || !validTime(item.readAt) || !validAnchor(item.anchor)) throw new Error('Invalid file record');
    const format = legacy ? 'txt' : item.format;
    if (!(BOOK_FORMATS as readonly string[]).includes(format) || (item.title !== undefined && (typeof item.title !== 'string' || item.title.length > 300))) throw new Error('Invalid book format');
    const bookmarks: Bookmark[] = legacy ? [] : item.bookmarks;
    if (!Array.isArray(bookmarks) || bookmarks.length > 1000 || new Set(bookmarks.map((mark) => mark?.id)).size !== bookmarks.length) throw new Error('Invalid bookmarks');
    for (const mark of bookmarks) {
      if (!mark || typeof mark.id !== 'string' || !/^[a-z\d-]{1,80}$/i.test(mark.id) || typeof mark.label !== 'string' || !mark.label.trim() || mark.label.length > 120 || !validAnchor(mark.anchor) || !validTime(mark.createdAt)) throw new Error('Invalid bookmark');
    }
    if (item.txtEncoding !== undefined && (format !== 'txt' || !TXT_ENCODINGS.includes(item.txtEncoding))) throw new Error('Invalid encoding');
    if (item.needsVerification !== undefined && typeof item.needsVerification !== 'boolean') throw new Error('Invalid verification flag');
    if (item.mobileContent !== undefined && !/^[a-f0-9]{64}$/.test(item.mobileContent)) throw new Error('Invalid private content reference');
    if (item.fingerprint !== undefined && !/^[a-f0-9]{64}$/.test(item.fingerprint)) throw new Error('Invalid fingerprint');
    if (item.contentVersion !== undefined && ![1, 2].includes(item.contentVersion)) throw new Error('Invalid content model');
    if (item.recovery && (!validAnchor(item.recovery.anchor) || !Number.isSafeInteger(item.recovery.length) || item.recovery.length < 0 || !Array.isArray(item.recovery.bookmarks))) throw new Error('Invalid recovery');
    if (item.recovery) {
      const copy = { ...item, recovery: undefined, anchor: item.recovery.anchor, length: item.recovery.length, bookmarks: item.recovery.bookmarks };
      validateState({ ...defaults(), files: { [id]: copy } });
    }
    if (Object.values(result.files).some((other) => fileId(other.path) === fileId(item.path))) throw new Error('Duplicate file path');
    result.files[id] = { ...item, format, contentVersion: item.contentVersion ?? 1, anchor: clampPosition(item.anchor, item.length, format), bookmarks: bookmarks.map((mark) => ({ ...mark, anchor: clampPosition(mark.anchor, item.length, format) })) };
  }
  if (raw.recent !== null) {
    if (!raw.recent || typeof raw.recent.path !== 'string' || !result.files[raw.recent.id] || result.files[raw.recent.id].path !== raw.recent.path) throw new Error('Invalid recent file');
    result.recent = { id: raw.recent.id, path: raw.recent.path };
  }
  if (!legacy) {
    if (!raw.preferences || typeof raw.preferences.sidebarVisible !== 'boolean' || !validScale(raw.preferences.pdfScale) || !raw.timer || !validTime(raw.timer.elapsedMs) || (raw.timer.alarmAt !== null && (!Number.isSafeInteger(raw.timer.alarmAt) || raw.timer.alarmAt < 0))) throw new Error('Invalid preferences or timer');
    result.preferences = { ...DEFAULT_PREFERENCES, ...raw.preferences }; validatePreferences(result.preferences); result.timer = { ...raw.timer };
  }
  return result;
}

function validatePreferences(value: Partial<Preferences>) {
  if (Object.keys(value).some((key) => !Object.hasOwn(DEFAULT_PREFERENCES, key)) ||
    (value.sidebarVisible !== undefined && typeof value.sidebarVisible !== 'boolean') ||
    (value.pdfScale !== undefined && !validScale(value.pdfScale)) ||
    (value.pdfMode !== undefined && !['manual', 'width', 'page'].includes(value.pdfMode)) ||
    (value.theme !== undefined && !['light', 'dark', 'system'].includes(value.theme)) ||
    (value.fontFamily !== undefined && !['serif', 'sans'].includes(value.fontFamily)) ||
    (value.lineHeight !== undefined && ![1.5, 1.9, 2.3].includes(value.lineHeight)) ||
    (value.readingWidth !== undefined && ![600, 760, 920].includes(value.readingWidth)) ||
    (value.txtChapters !== undefined && typeof value.txtChapters !== 'boolean')) throw new Error('无效的界面设置。');
}

export class StateStore {
  state = defaults();
  warning?: string;
  private queue: Promise<void> = Promise.resolve();
  private preserveOriginal = false;
  readonly filename: string;
  constructor(readonly directory: string, private io = fs) { this.filename = path.join(directory, 'state.json'); }
  record(id: unknown) { return typeof id === 'string' && Object.hasOwn(this.state.files, id) ? this.state.files[id] : undefined; }
  async load() {
    try {
      const content = await this.io.readFile(this.filename, 'utf8'), raw = JSON.parse(content);
      this.state = validateState(raw);
      if (raw.schemaVersion < 4) {
        try { await this.io.writeFile(`${this.filename}.v${raw.schemaVersion}-backup-${Date.now()}`, content, { encoding: 'utf8', flag: 'wx' }); }
        catch { this.preserveOriginal = true; this.warning = '旧版阅读记录已载入，但无法备份。当前可以继续阅读，进度暂未写入，以保留原有记录。'; }
      }
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.warning = '设置文件损坏或无法读取，已使用默认设置。原文件已保留供排查。';
        try { await this.io.rename(this.filename, `${this.filename}.corrupt-${Date.now()}`); }
        catch { this.preserveOriginal = true; this.warning = '设置文件无法读取或备份，已使用默认设置；原文件仍保留在数据目录。'; }
      }
    }
  }
  library(): LibraryEntry[] {
    return Object.values(this.state.files).sort((a, b) => b.readAt - a.readAt || a.path.localeCompare(b.path)).map((record) => ({
      id: record.id, name: path.basename(record.path), title: record.title, format: record.format,
      length: record.length, anchor: { ...record.anchor }, readAt: record.readAt,
      bookmarks: record.bookmarks.map((mark) => ({ ...mark, anchor: { ...mark.anchor } }))
    }));
  }
  opened(record: FileRecord, active = true) { this.state.files[record.id] = record; if (active) this.state.recent = { id: record.id, path: record.path }; }
  update(input: unknown) {
    const value = input as SaveInput;
    if (!value || !validFont(value.fontSize)) throw new Error('无效的字号设置。');
    if (value.position) {
      const { id, anchor, pageCount } = value.position, record = this.record(id);
      if (!record || !validAnchor(anchor)) throw new Error('无效的阅读位置。');
      if (pageCount !== undefined) {
        if (record.format !== 'pdf' || !Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > 100_000) throw new Error('无效的 PDF 页数。');
        record.length = pageCount;
      }
      record.anchor = clampPosition(anchor, record.length, record.format); record.readAt = Date.now();
    }
    this.state.fontSize = value.fontSize;
  }
  preferences(input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('无效的界面设置。');
    const value = input as Partial<Preferences>;
    validatePreferences(value);
    this.state.preferences = { ...this.state.preferences, ...value };
  }
  async backup() {
    const content = JSON.stringify(this.state);
    const next = this.queue.catch(() => {}).then(async () => {
      if (this.preserveOriginal) throw new Error('无法备份原记录，已取消操作。');
      await this.io.mkdir(this.directory, { recursive: true });
      await this.io.writeFile(`${this.filename}.recovery-${randomUUID()}`, content, { encoding: 'utf8', flag: 'wx' });
    });
    this.queue = next; await next;
  }
  async transaction(fileId: string, change: () => void) {
    await this.backup();
    const previous = structuredClone(this.state.files[fileId]), previousRecent = this.state.recent;
    change(); const modified = this.state.files[fileId], modifiedRecent = this.state.recent;
    try { await this.flush(); }
    catch (error) {
      // A different book may have opened while this write was pending. Roll
      // back only the record owned by this operation, never the whole library.
      if (this.state.files[fileId] === modified) this.state.files[fileId] = previous;
      if (this.state.recent === modifiedRecent) this.state.recent = previousRecent;
      throw error;
    }
  }
  async manage(input: ManageCommand) {
    const record = input && this.record(input.fileId);
    if (!record || !['remove', 'reset', 'keep'].includes(input.action)) throw new Error('无效的书库操作。');
    await this.transaction(record.id, () => {
      if (input.action === 'remove') {
        delete this.state.files[record.id];
        if (this.state.recent?.id === record.id) this.state.recent = null;
      } else {
        if (input.action === 'reset') { record.anchor = { offset: 0, top: 0 }; record.bookmarks = []; }
        delete record.recovery;
      }
    });
  }
  bookmark(input: unknown) {
    const value = input as BookmarkCommand;
    const record = value && this.record(value.fileId);
    if (!record) throw new Error('找不到这本书，请先打开电子书。');
    if (value.action === 'add') {
      if (!validAnchor(value.anchor) || typeof value.label !== 'string' || !value.label.trim() || value.label.length > 120 || !record.length) throw new Error('无法添加此书签，请先打开可阅读的内容。');
      const anchor = clampPosition(value.anchor, record.length, record.format);
      if (record.bookmarks.some((mark) => mark.anchor.offset === anchor.offset && Math.abs(mark.anchor.top - anchor.top) < (record.format === 'pdf' ? 0.005 : 24))) return;
      if (record.bookmarks.length >= 1000) throw new Error('这本书的书签已达到 1000 个。');
      record.bookmarks.push({ id: randomUUID(), anchor, label: value.label.trim(), createdAt: Date.now() });
    } else if (value.action === 'remove') {
      if (typeof value.bookmarkId !== 'string' || !record.bookmarks.some((mark) => mark.id === value.bookmarkId)) throw new Error('找不到此书签。');
      record.bookmarks = record.bookmarks.filter((mark) => mark.id !== value.bookmarkId);
    } else throw new Error('无效的书签操作。');
  }
  flush(): Promise<void> {
    const snapshot = JSON.stringify(this.state);
    const next = this.queue.catch(() => {}).then(async () => {
      if (this.preserveOriginal) throw new Error('Original state cannot be backed up');
      await this.io.mkdir(this.directory, { recursive: true });
      const temp = `${this.filename}.tmp`;
      await this.io.writeFile(temp, snapshot, 'utf8'); await this.io.rename(temp, this.filename);
    });
    this.queue = next; return next;
  }
}
