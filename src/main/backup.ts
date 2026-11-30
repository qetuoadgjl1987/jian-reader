import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { defaults, validateState, type StateStore } from './store';
import { fileId } from './identity';
import type { BackupPreview, FileRecord, ReaderState } from '../shared/types';

export const BACKUP_LIMIT = 16 * 1024 ** 2;
const identity = (record: FileRecord) => record.fingerprint ? `${record.format}:${record.fingerprint}` : undefined;
export function exportBackup(state: ReaderState) {
  const copy = structuredClone(state); copy.timer = { elapsedMs: 0, alarmAt: null }; copy.recent = null;
  return JSON.stringify({ kind: 'jian-reader-backup', version: 1, createdAt: new Date().toISOString(), state: copy }, null, 2);
}
export function parseBackup(content: string): ReaderState {
  if (Buffer.byteLength(content) > BACKUP_LIMIT) throw new Error('备份超过 16 MiB 限额。');
  const raw = JSON.parse(content);
  if (raw?.kind !== 'jian-reader-backup' || raw.version !== 1) throw new Error('不支持的备份类型或版本。');
  if (!raw.state?.files || Object.keys(raw.state.files).length > 5000) throw new Error('备份书籍数量超过 5000 本限额。');
  // Discard scheduling and recent-file fields before validation. Whitelist the
  // persisted model below rather than copying arbitrary backup properties.
  const state = validateState({ ...raw.state, timer: defaults().timer, recent: null });
  let bookmarks = 0;
  for (const [id, record] of Object.entries(state.files)) {
    bookmarks += record.bookmarks.length + (record.recovery?.bookmarks.length || 0);
    if (bookmarks > 50000) throw new Error('备份书签数量超过 50000 条限额。');
    state.files[id] = {
      id, path: record.path, size: record.size, mtimeMs: record.mtimeMs, length: record.length,
      anchor: record.anchor, readAt: record.readAt, format: record.format, title: record.title,
      bookmarks: record.bookmarks.map(({ id, label, anchor, createdAt }) => ({ id, label, anchor, createdAt })),
      fingerprint: record.fingerprint, contentVersion: record.contentVersion, txtEncoding: record.txtEncoding,
      recovery: record.recovery, needsVerification: true
    };
  }
  return state;
}
function match(local: ReaderState, incoming: FileRecord) {
  const byId = local.files[incoming.id], key = identity(incoming);
  if (byId && (!key || identity(byId) !== key)) throw new Error(`书籍身份冲突：${path.basename(incoming.path)}。本机记录未更改。`);
  const byPath = Object.values(local.files).find((record) => fileId(record.path) === fileId(incoming.path));
  if (byPath && identity(byPath) !== key) throw new Error(`路径身份冲突：${path.basename(incoming.path)}。请先整理备份中的重复记录。`);
  const same = byId || byPath || (key && Object.values(local.files).find((record) => identity(record) === key));
  return same || undefined;
}
export function previewBackup(local: ReaderState, incoming: ReaderState): BackupPreview {
  const preview: BackupPreview = { books: 0, bookmarks: 0, added: 0, conflicts: [] };
  const seen = new Set<string>();
  for (const record of Object.values(incoming.files)) {
    const key = identity(record); if (!key) throw new Error('备份包含缺少内容指纹的书籍，请在原应用重新打开该书后再次导出。');
    if (seen.has(key)) throw new Error('备份包含重复的书籍身份。'); seen.add(key);
    preview.books++; preview.bookmarks += record.bookmarks.length;
    const same = match(local, record);
    if (same) preview.conflicts.push({ id: record.id, name: record.title || path.basename(record.path) }); else preview.added++;
  }
  return preview;
}
export async function mergeBackup(store: StateStore, incoming: ReaderState, choices: Record<string, 'local' | 'incoming'>, settings: boolean) {
  const preview = previewBackup(store.state, incoming);
  if (!choices || typeof choices !== 'object' || Array.isArray(choices) || typeof settings !== 'boolean' || preview.conflicts.some(({ id }) => !['local', 'incoming'].includes(choices[id]))) throw new Error('请为每本冲突书籍选择保留本机或采用备份。');
  await store.backup();
  const previous = store.state, next = structuredClone(previous);
  for (const record of Object.values(incoming.files)) {
    const same = match(next, record);
    if (!same) { next.files[record.id] = structuredClone(record); continue; }
    if (choices[record.id] === 'local') continue;
    const marks = [...same.bookmarks];
    for (const mark of record.bookmarks) {
      if (marks.some((item) => item.anchor.offset === mark.anchor.offset && Math.abs(item.anchor.top - mark.anchor.top) < (same.format === 'pdf' ? .005 : 24))) continue;
      marks.push({ ...mark, id: marks.some((item) => item.id === mark.id) ? randomUUID() : mark.id });
    }
    if (marks.length > 1000) throw new Error('合并后的书签超过每本 1000 条限额。');
    next.files[same.id] = { ...same, anchor: { ...record.anchor }, bookmarks: marks, txtEncoding: record.txtEncoding ?? same.txtEncoding };
  }
  if (settings) { next.fontSize = incoming.fontSize; next.preferences = { ...incoming.preferences }; }
  store.state = validateState(next);
  // ReadingClock owns this object for the lifetime of the app. Keep its live
  // reference so later checkpoints and alarm cancellation persist normally.
  store.state.timer = previous.timer;
  try { await store.flush(); } catch (error) { store.state = previous; throw error; }
}
