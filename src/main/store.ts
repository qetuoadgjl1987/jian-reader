import { promises as fs } from 'node:fs';
import path from 'node:path';
import { FONT, type ReaderState, type SaveInput, type FileRecord } from '../shared/types';
import { clampAnchor } from '../core/position';
import { fileId } from './identity';

export const defaults = (): ReaderState => ({ schemaVersion: 1, fontSize: FONT.initial, recent: null, files: {} });
export function validFont(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= FONT.min && Number(value) <= FONT.max && (Number(value) - FONT.min) % FONT.step === 0;
}
export function validateState(value: unknown): ReaderState {
  const raw = value as ReaderState;
  if (!raw || raw.schemaVersion !== 1 || !validFont(raw.fontSize) || !raw.files || typeof raw.files !== 'object' || Array.isArray(raw.files)) throw new Error('Invalid state');
  const result = defaults(); result.fontSize = raw.fontSize;
  for (const [id, item] of Object.entries(raw.files)) {
    if (!item || typeof item.path !== 'string' || !path.isAbsolute(item.path) || id !== fileId(item.path) || item.id !== id ||
      !Number.isSafeInteger(item.size) || item.size < 0 || !Number.isFinite(item.mtimeMs) || item.mtimeMs < 0 ||
      !Number.isSafeInteger(item.length) || item.length < 0 || !Number.isFinite(item.readAt) || item.readAt < 0 ||
      !item.anchor || !Number.isFinite(item.anchor.offset) || !Number.isFinite(item.anchor.top)) throw new Error('Invalid file record');
    result.files[id] = { ...item, anchor: clampAnchor(item.anchor, item.length) };
  }
  if (raw.recent !== null) {
    if (!raw.recent || typeof raw.recent.path !== 'string' || raw.recent.id !== fileId(raw.recent.path) || !result.files[raw.recent.id] || result.files[raw.recent.id].path !== raw.recent.path) throw new Error('Invalid recent file');
    result.recent = { id: raw.recent.id, path: raw.recent.path };
  }
  return result;
}

export class StateStore {
  state = defaults();
  warning?: string;
  private queue: Promise<void> = Promise.resolve();
  private preserveOriginal = false;
  readonly filename: string;
  constructor(readonly directory: string, private io = fs) { this.filename = path.join(directory, 'state.json'); }
  async load() {
    try { this.state = validateState(JSON.parse(await this.io.readFile(this.filename, 'utf8'))); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.warning = '设置文件损坏或无法读取，已使用默认设置。原文件已保留供排查。';
        try { await this.io.rename(this.filename, `${this.filename}.corrupt-${Date.now()}`); }
        catch { this.preserveOriginal = true; this.warning = '设置文件无法读取或备份，已使用默认设置；原文件仍保留在数据目录。'; }
      }
    }
  }
  opened(record: FileRecord) {
    this.state.files[record.id] = record;
    this.state.recent = { id: record.id, path: record.path };
  }
  update(input: unknown) {
    const value = input as SaveInput;
    if (!value || !validFont(value.fontSize)) throw new Error('无效的字号设置。');
    if (value.position) {
      const { id, anchor } = value.position;
      const record = this.state.files[id];
      if (!record || !anchor || !Number.isFinite(anchor.offset) || !Number.isFinite(anchor.top)) throw new Error('无效的阅读位置。');
      record.anchor = clampAnchor(anchor, record.length);
      record.readAt = Date.now();
    }
    this.state.fontSize = value.fontSize;
  }
  flush(): Promise<void> {
    // Serialize snapshots in call order, and permit a later retry after a failed write.
    const snapshot = JSON.stringify(this.state);
    const next = this.queue.catch(() => {}).then(async () => {
      if (this.preserveOriginal) throw new Error('Original state cannot be backed up');
      await this.io.mkdir(this.directory, { recursive: true });
      const temp = `${this.filename}.tmp`;
      await this.io.writeFile(temp, snapshot, 'utf8');
      await this.io.rename(temp, this.filename);
    });
    this.queue = next;
    return next;
  }
}
